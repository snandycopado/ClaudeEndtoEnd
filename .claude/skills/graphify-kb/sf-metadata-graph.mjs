#!/usr/bin/env node
/**
 * Adds the Salesforce metadata layer to graphify's knowledge graph.
 *
 * graphify parses Apex, LWC JavaScript, Markdown, YAML and JSON with tree-sitter, but it has no extractor for the
 * Salesforce XML metadata (objects, fields, permission sets, layouts, FlexiPages, Custom Metadata, ...). This script
 * reads force-app/main/default, turns that metadata into nodes and edges, links them to the Apex / LWC / trigger nodes
 * graphify already built, and writes them into .claude/graphify-out/graph.json. Run `graphify cluster-only .` afterwards so the
 * communities, GRAPH_REPORT.md and graph.html include the new nodes.
 *
 * Idempotent: nodes and edges from a previous run (_origin "sf-metadata") are removed first.
 * Read-only on force-app. No network. Usage: node .claude/skills/graphify-kb/sf-metadata-graph.mjs [repoRoot] [graph.json] (build.mjs passes both)
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(process.argv[2] || ".");
const SRC = path.join(ROOT, "force-app", "main", "default");
const GRAPH = path.resolve(
  process.argv[3] || path.join(ROOT, ".claude", "graphify-out", "graph.json")
);
const ORIGIN = "sf-metadata";

if (!fs.existsSync(GRAPH)) {
  console.error(`No ${GRAPH}. Run node .claude/skills/graphify-kb/build.mjs.`);
  process.exit(1);
}
const graph = JSON.parse(fs.readFileSync(GRAPH, "utf8"));
graph.nodes = graph.nodes.filter((n) => n._origin !== ORIGIN);
graph.links = graph.links.filter((l) => l._origin !== ORIGIN);
const existing = new Set(graph.nodes.map((n) => n.id));

// ---------- helpers ----------
const rel = (p) => path.relative(ROOT, p).split(path.sep).join("/");
const slug = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
const read = (p) => fs.readFileSync(p, "utf8");
const ls = (d) => (fs.existsSync(d) ? fs.readdirSync(d) : []);
const tag = (xml, t) => {
  const m = xml.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`));
  return m ? m[1].trim() : undefined;
};
const blocks = (xml, t) =>
  [...xml.matchAll(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`, "g"))].map(
    (m) => m[1]
  );
const lineOf = (text, idx) => `L${text.slice(0, idx).split("\n").length}`;

const newNodes = new Map();
const newLinks = [];
const linkKeys = new Set();

function node(id, label, file, kind, extra = {}) {
  if (!newNodes.has(id)) {
    newNodes.set(id, {
      id,
      label,
      norm_label: label.toLowerCase(),
      file_type: "code",
      sf_type: kind,
      source_file: file ? rel(file) : undefined,
      source_location: "L1",
      _origin: ORIGIN,
      ...extra
    });
  }
  return id;
}
function link(source, target, relation, file, opts = {}) {
  if (!source || !target || source === target) return;
  const key = `${source}|${relation}|${target}`;
  if (linkKeys.has(key)) return;
  linkKeys.add(key);
  newLinks.push({
    source,
    target,
    relation,
    confidence: opts.inferred ? "INFERRED" : "EXTRACTED",
    confidence_score: opts.inferred ? 0.7 : 1,
    source_file: file ? rel(file) : undefined,
    source_location: opts.loc || "L1",
    weight: 1,
    _origin: ORIGIN
  });
}

// ---------- objects, fields, record types, validation rules, field sets ----------
const objId = (api) => `sf_object_${slug(api)}`;
const fieldId = (obj, f) => `sf_field_${slug(obj)}_${slug(f)}`;
const objects = new Set();
const fieldsByName = new Map(); // Field__c -> [fieldId]

function ensureObject(api, file) {
  objects.add(api);
  return node(objId(api), api, file, "object");
}

for (const obj of ls(path.join(SRC, "objects"))) {
  const dir = path.join(SRC, "objects", obj);
  const metaFile = path.join(dir, `${obj}.object-meta.xml`);
  const meta = fs.existsSync(metaFile) ? read(metaFile) : "";
  const o = ensureObject(obj, fs.existsSync(metaFile) ? metaFile : dir);
  const n = newNodes.get(o);
  n.description = tag(meta, "description");
  n.sf_label = tag(meta, "label");

  for (const f of ls(path.join(dir, "fields"))) {
    const file = path.join(dir, "fields", f);
    const xml = read(file);
    const api = tag(xml, "fullName") || f.replace(".field-meta.xml", "");
    const id = node(fieldId(obj, api), `${obj}.${api}`, file, "field", {
      field_type: tag(xml, "type"),
      description: tag(xml, "description")
    });
    link(o, id, "contains", file);
    if (!fieldsByName.has(api)) fieldsByName.set(api, []);
    fieldsByName.get(api).push(id);
    const ref = tag(xml, "referenceTo");
    if (ref) link(id, ensureObject(ref), "references", file);
  }
  for (const [sub, kind, ext] of [
    ["recordTypes", "record_type", ".recordType-meta.xml"],
    ["validationRules", "validation_rule", ".validationRule-meta.xml"],
    ["fieldSets", "field_set", ".fieldSet-meta.xml"],
    ["listViews", "list_view", ".listView-meta.xml"],
    ["compactLayouts", "compact_layout", ".compactLayout-meta.xml"],
    ["businessProcesses", "business_process", ".businessProcess-meta.xml"]
  ]) {
    for (const f of ls(path.join(dir, sub))) {
      const file = path.join(dir, sub, f);
      const name = f.replace(ext, "");
      const id = node(
        `sf_${kind}_${slug(obj)}_${slug(name)}`,
        `${obj}.${name}`,
        file,
        kind,
        { description: tag(read(file), "description") }
      );
      link(o, id, "contains", file);
      // fields referenced by validation rules / field sets
      const xml = read(file);
      for (const [api, ids] of fieldsByName)
        if (xml.includes(api))
          for (const fid of ids)
            if (fid.startsWith(`sf_field_${slug(obj)}_`))
              link(id, fid, "uses", file);
    }
  }
}

// ---------- Apex / trigger / LWC node resolution (nodes graphify built) ----------
function apexNode(name) {
  const base = `force_app_main_default_classes_${slug(name)}`;
  if (existing.has(`${base}_${slug(name)}`)) return `${base}_${slug(name)}`;
  if (existing.has(base)) return base;
  return node(
    `sf_apex_${slug(name)}`,
    name,
    path.join(SRC, "classes", `${name}.cls`),
    "apex_class"
  );
}
function lwcNode(name) {
  const base = `force_app_main_default_lwc_${slug(name)}_${slug(name)}`;
  for (const id of [`${base}_${slug(name)}`, base])
    if (existing.has(id)) return id;
  return node(`sf_lwc_${slug(name)}`, name, path.join(SRC, "lwc", name), "lwc");
}

/** Links code text to the custom objects and fields it mentions (token match). */
function linkSchemaRefs(fromId, text, file) {
  for (const obj of objects) {
    if (!/__(c|mdt|e)$/.test(obj)) continue; // standard objects: too many false hits in prose
    const i = text.search(new RegExp(`\\b${obj}\\b`));
    if (i >= 0)
      link(fromId, objId(obj), "uses", file, { loc: lineOf(text, i) });
  }
  for (const [api, ids] of fieldsByName) {
    if (!/__c$/.test(api)) continue;
    const i = text.search(new RegExp(`\\b${api}\\b`));
    if (i < 0) continue;
    // Obj.Field__c → exact; bare Field__c on several objects → inferred to each
    for (const fid of ids) {
      const obj = newNodes.get(fid).label.split(".")[0];
      const exact = new RegExp(`\\b${obj}\\.${api}\\b`).test(text);
      if (exact || ids.length === 1)
        link(fromId, fid, "uses", file, { loc: lineOf(text, i) });
      else
        link(fromId, fid, "uses", file, {
          loc: lineOf(text, i),
          inferred: true
        });
    }
  }
}

// ---------- custom labels ----------
const labelId = (name) => `sf_label_${slug(name)}`;
const labelsFile = path.join(SRC, "labels", "CustomLabels.labels-meta.xml");
if (fs.existsSync(labelsFile)) {
  for (const b of blocks(read(labelsFile), "labels")) {
    const name = tag(b, "fullName");
    node(labelId(name), `Label.${name}`, labelsFile, "custom_label", {
      description: tag(b, "value"),
      category: tag(b, "categories")
    });
  }
}

// ---------- Apex classes ----------
for (const f of ls(path.join(SRC, "classes")).filter((f) =>
  f.endsWith(".cls")
)) {
  const file = path.join(SRC, "classes", f);
  const text = read(file);
  const id = apexNode(f.replace(".cls", ""));
  linkSchemaRefs(id, text, file);
  for (const m of text.matchAll(/\b(?:System\.)?Label\.(\w+)/g))
    if (newNodes.has(labelId(m[1])))
      link(id, labelId(m[1]), "uses", file, { loc: lineOf(text, m.index) });
}

// ---------- triggers ----------
for (const f of ls(path.join(SRC, "triggers")).filter((f) =>
  f.endsWith(".trigger")
)) {
  const file = path.join(SRC, "triggers", f);
  const text = read(file);
  const name = f.replace(".trigger", "");
  const m = text.match(/trigger\s+\w+\s+on\s+(\w+)/i);
  const base = `force_app_main_default_triggers_${slug(name)}`;
  const tid = existing.has(`${base}_${slug(name)}`)
    ? `${base}_${slug(name)}`
    : existing.has(base)
      ? base
      : node(`sf_trigger_${slug(name)}`, name, file, "trigger");
  if (m) link(tid, ensureObject(m[1]), "triggers_on", file);
}
// graphify makes its own node for the trigger's object name (e.g. "Onboarding_Task__c" in the trigger file):
// tie it to the metadata object so queries cross from one to the other.
for (const n of graph.nodes) {
  if (!(n.source_file || "").includes("/triggers/")) continue;
  if (objects.has(n.label) && n.id !== objId(n.label))
    link(n.id, objId(n.label), "same_as", path.join(ROOT, n.source_file));
}

// ---------- LWC ----------
for (const name of ls(path.join(SRC, "lwc")).filter(
  (d) => !d.startsWith(".")
)) {
  const dir = path.join(SRC, "lwc", name);
  if (!fs.statSync(dir).isDirectory()) continue;
  const id = lwcNode(name);
  const metaFile = path.join(dir, `${name}.js-meta.xml`);
  if (fs.existsSync(metaFile)) {
    const meta = read(metaFile);
    for (const o of blocks(meta, "object"))
      link(id, ensureObject(o), "placed_on", metaFile);
  }
  for (const f of ls(dir).filter((f) => /\.(js|html)$/.test(f))) {
    const file = path.join(dir, f);
    const text = read(file);
    for (const m of text.matchAll(/@salesforce\/schema\/(\w+)(?:\.(\w+))?/g)) {
      const [, obj, fld] = m;
      const loc = lineOf(text, m.index);
      if (fld) {
        const fid = fieldId(obj, fld);
        if (!newNodes.has(fid)) {
          node(fid, `${obj}.${fld}`, undefined, "field", { standard: true });
          link(ensureObject(obj), fid, "contains", undefined);
        }
        link(id, fid, "reads", file, { loc });
      } else link(id, ensureObject(obj), "uses", file, { loc });
    }
    for (const m of text.matchAll(/@salesforce\/apex\/(\w+)\.(\w+)/g))
      link(id, apexNode(m[1]), "calls", file, { loc: lineOf(text, m.index) });
    for (const m of text.matchAll(/@salesforce\/label\/c\.(\w+)/g))
      if (newNodes.has(labelId(m[1])))
        link(id, labelId(m[1]), "uses", file, { loc: lineOf(text, m.index) });
    for (const m of text.matchAll(/<c-([a-z0-9-]+)/g)) {
      const child = m[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      link(id, lwcNode(child), "contains", file, {
        loc: lineOf(text, m.index)
      });
    }
  }
}

// ---------- permission sets ----------
for (const f of ls(path.join(SRC, "permissionsets"))) {
  const file = path.join(SRC, "permissionsets", f);
  const xml = read(file);
  const name = f.replace(".permissionset-meta.xml", "");
  const id = node(
    `sf_permset_${slug(name)}`,
    `PermissionSet ${name}`,
    file,
    "permission_set",
    {
      description: tag(xml, "description")
    }
  );
  for (const b of blocks(xml, "objectPermissions")) {
    const o = tag(b, "object");
    const access = ["Create", "Read", "Edit", "Delete"].filter(
      (a) => tag(b, `allow${a}`) === "true"
    );
    if (access.length)
      link(
        id,
        ensureObject(o),
        `grants_${access.join("_").toLowerCase()}`,
        file
      );
  }
  for (const b of blocks(xml, "fieldPermissions")) {
    const [o, fld] = (tag(b, "field") || "").split(".");
    if (!fld) continue;
    const fid = fieldId(o, fld);
    if (!newNodes.has(fid)) {
      node(fid, `${o}.${fld}`, undefined, "field", { standard: true });
      link(ensureObject(o), fid, "contains", undefined);
    }
    link(
      id,
      fid,
      tag(b, "editable") === "true" ? "grants_edit" : "grants_read",
      file
    );
  }
  for (const b of blocks(xml, "classAccesses"))
    if (tag(b, "enabled") === "true")
      link(id, apexNode(tag(b, "apexClass")), "grants_access", file);
  for (const b of blocks(xml, "customPermissions"))
    if (tag(b, "enabled") === "true")
      link(
        id,
        node(
          `sf_custom_permission_${slug(tag(b, "name"))}`,
          `CustomPermission ${tag(b, "name")}`,
          undefined,
          "custom_permission"
        ),
        "grants_access",
        file
      );
  for (const b of blocks(xml, "applicationVisibilities"))
    if (tag(b, "visible") === "true")
      link(
        id,
        node(
          `sf_app_${slug(tag(b, "application"))}`,
          `App ${tag(b, "application")}`,
          undefined,
          "application"
        ),
        "grants_access",
        file
      );
}

// ---------- layouts ----------
for (const f of ls(path.join(SRC, "layouts"))) {
  const file = path.join(SRC, "layouts", f);
  const name = f.replace(".layout-meta.xml", "");
  const obj = name.split("-")[0];
  const id = node(`sf_layout_${slug(name)}`, `Layout ${name}`, file, "layout");
  link(id, ensureObject(obj), "layout_for", file);
  const xml = read(file);
  for (const b of blocks(xml, "layoutItems")) {
    const fld = tag(b, "field");
    if (!fld) continue;
    const fid = fieldId(obj, fld);
    if (!newNodes.has(fid)) {
      node(fid, `${obj}.${fld}`, undefined, "field", { standard: true });
      link(ensureObject(obj), fid, "contains", undefined);
    }
    link(id, fid, "displays", file);
  }
}

// ---------- FlexiPages ----------
for (const f of ls(path.join(SRC, "flexipages"))) {
  const file = path.join(SRC, "flexipages", f);
  const xml = read(file);
  const name = f.replace(".flexipage-meta.xml", "");
  const id = node(
    `sf_flexipage_${slug(name)}`,
    `FlexiPage ${name}`,
    file,
    "flexipage",
    {
      description: tag(xml, "description")
    }
  );
  const sobj = tag(xml, "sobjectType");
  if (sobj) link(id, ensureObject(sobj), "record_page_for", file);
  for (const c of new Set(blocks(xml, "componentName"))) {
    if (c.includes(":") && !c.startsWith("c:")) continue; // standard components (force:, flexipage:)
    link(id, lwcNode(c.replace(/^c:/, "")), "contains", file);
  }
}

// ---------- Custom Metadata records ----------
for (const f of ls(path.join(SRC, "customMetadata"))) {
  const file = path.join(SRC, "customMetadata", f);
  const [type, rec] = f.replace(".md-meta.xml", "").split(".");
  const id = node(
    `sf_cmdt_${slug(type)}_${slug(rec)}`,
    `${type}.${rec}`,
    file,
    "custom_metadata_record",
    {
      description: tag(read(file), "label")
    }
  );
  link(id, ensureObject(`${type}__mdt`), "record_of", file);
}

// ---------- Path assistants, apps, tabs, custom permissions, email templates ----------
for (const f of ls(path.join(SRC, "pathAssistants"))) {
  const file = path.join(SRC, "pathAssistants", f);
  const xml = read(file);
  const name = f.replace(".pathAssistant-meta.xml", "");
  const id = node(
    `sf_path_${slug(name)}`,
    `Path ${name}`,
    file,
    "path_assistant"
  );
  const o = tag(xml, "entityName");
  if (o) link(id, ensureObject(o), "path_for", file);
  const fld = tag(xml, "fieldName");
  if (o && fld && newNodes.has(fieldId(o, fld)))
    link(id, fieldId(o, fld), "uses", file);
  const rt = tag(xml, "recordTypeName");
  if (o && rt && newNodes.has(`sf_record_type_${slug(o)}_${slug(rt)}`))
    link(id, `sf_record_type_${slug(o)}_${slug(rt)}`, "uses", file);
}
for (const f of ls(path.join(SRC, "applications"))) {
  const file = path.join(SRC, "applications", f);
  const name = f.replace(".app-meta.xml", "");
  const id = node(`sf_app_${slug(name)}`, `App ${name}`, file, "application");
  newNodes.get(id).source_file = rel(file);
  const xml = read(file);
  for (const b of blocks(xml, "actionOverrides")) {
    const page = tag(b, "content");
    if (page)
      link(
        id,
        node(
          `sf_flexipage_${slug(page)}`,
          `FlexiPage ${page}`,
          undefined,
          "flexipage"
        ),
        "overrides_with",
        file
      );
  }
}
for (const f of ls(path.join(SRC, "tabs"))) {
  const file = path.join(SRC, "tabs", f);
  const name = f.replace(".tab-meta.xml", "");
  const id = node(`sf_tab_${slug(name)}`, `Tab ${name}`, file, "tab");
  if (/__c$/.test(name)) link(id, ensureObject(name), "tab_for", file);
}
for (const f of ls(path.join(SRC, "customPermissions"))) {
  const file = path.join(SRC, "customPermissions", f);
  const name = f.replace(".customPermission-meta.xml", "");
  const id = node(
    `sf_custom_permission_${slug(name)}`,
    `CustomPermission ${name}`,
    file,
    "custom_permission"
  );
  newNodes.get(id).source_file = rel(file);
}
function walk(d) {
  return ls(d).flatMap((f) => {
    const p = path.join(d, f);
    return fs.statSync(p).isDirectory() ? walk(p) : [p];
  });
}
for (const file of walk(path.join(SRC, "email")).filter((p) =>
  p.endsWith(".email")
)) {
  const name = path.basename(file, ".email");
  const id = node(
    `sf_email_${slug(name)}`,
    `EmailTemplate ${name}`,
    file,
    "email_template"
  );
  linkSchemaRefs(id, read(file), file);
}
// Apex that references email templates / custom permissions by developer name
for (const f of ls(path.join(SRC, "classes")).filter((f) =>
  f.endsWith(".cls")
)) {
  const file = path.join(SRC, "classes", f);
  const text = read(file);
  for (const [nid, n] of newNodes) {
    if (!["email_template", "custom_permission"].includes(n.sf_type)) continue;
    const dev = n.label.split(" ").pop();
    const i = text.indexOf(`'${dev}'`);
    if (i >= 0)
      link(apexNode(f.replace(".cls", "")), nid, "uses", file, {
        loc: lineOf(text, i),
        inferred: true
      });
  }
}

// ---------- write ----------
// graphify requires source_file on every node: standard objects/fields (no file in the repo) take the file that
// first references them.
for (const n of newNodes.values()) {
  if (n.source_file) continue;
  const l = newLinks.find(
    (x) => (x.target === n.id || x.source === n.id) && x.source_file
  );
  n.source_file = l ? l.source_file : "force-app/main/default";
}
for (const l of newLinks)
  if (!l.source_file)
    l.source_file = (
      newNodes.get(l.target) ||
      newNodes.get(l.source) ||
      {}
    ).source_file;
for (const n of newNodes.values())
  for (const k of Object.keys(n)) if (n[k] === undefined) delete n[k];
for (const l of newLinks)
  for (const k of Object.keys(l)) if (l[k] === undefined) delete l[k];
const allIds = new Set([...existing, ...newNodes.keys()]);
const links = newLinks.filter(
  (l) => allIds.has(l.source) && allIds.has(l.target)
);
graph.nodes.push(...newNodes.values());
graph.links.push(...links);
fs.writeFileSync(GRAPH, JSON.stringify(graph, null, 2));

const byType = {};
for (const n of newNodes.values())
  byType[n.sf_type] = (byType[n.sf_type] || 0) + 1;
console.log(
  `Salesforce metadata layer: +${newNodes.size} nodes, +${links.length} edges → ${rel(GRAPH)}`
);
console.log(
  "  " +
    Object.entries(byType)
      .sort((a, b) => b[1] - a[1])
      .map(([t, c]) => `${t} ${c}`)
      .join(", ")
);
