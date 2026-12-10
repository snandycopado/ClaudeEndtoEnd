// KAN-19: "Recently Added" tag on the product image (c-product-image-hero).
const { test, expect } = require("@playwright/test");
const sf = require("../../lib/salesforce");
const { soql } = require("../../lib/org");
const { uniqueName } = require("../../lib/test-data");
const { ProductHero } = require("../../pages/product-hero");

const APP = "Boarding Automation";

async function openProduct(page, id) {
  await page.goto(`${sf.baseUrl()}/lightning/r/Product2/${id}/view`);
  await sf.waitForLightning(page);
  const hero = new ProductHero(page);
  await expect(hero.root).toBeVisible({ timeout: 60_000 });
  return hero;
}

async function editDialog(page, hero) {
  await hero.editButton().click();
  const dialog = page
    .getByRole("dialog")
    .filter({ has: page.locator('button[name="SaveEdit"]') });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function save(dialog) {
  await dialog.locator('button[name="SaveEdit"]').click();
  await expect(dialog).toBeHidden();
}

test.describe.serial("Product recently added tag (KAN-19)", () => {
  let id;

  test("TC-46 Recently Added tag on a new active product (KAN-19)", async ({
    page
  }) => {
    const name = uniqueName("Product");
    await sf.openApp(page, APP);
    await sf.clickNavItem(page, "Products");
    await expect(page).toHaveURL(/\/lightning\/o\/Product2\/(list|home)/);
    const rt = await sf.clickNew(page);
    if (rt) await rt.getByRole("button", { name: "Next", exact: true }).click();
    await sf.fillField(page, "Product Name", name);
    const box = page.getByRole("checkbox", { name: "Active" });
    await expect(box).toBeVisible();
    await box.check();
    await page.locator('button[name="SaveEdit"]').click();
    await expect(page).toHaveURL(
      /\/lightning\/r\/Product2\/[a-zA-Z0-9]{15,18}\/view/,
      { timeout: 60_000 }
    );
    id = page.url().match(/\/r\/Product2\/([a-zA-Z0-9]{15,18})\/view/)[1];

    const hero = new ProductHero(page);
    await expect(hero.name()).toHaveText(name);
    await expect(hero.recentTag()).toBeVisible();
    await expect(hero.recentTag()).toHaveText("Recently Added");
    await expect(hero.recentTag()).toHaveClass(/product-tag_recent/);
    await expect(
      hero.root.locator('[data-id="inactive-assistive"]')
    ).toContainText("This product was added in the last month.");

    const [p] = soql(
      `SELECT IsActive FROM Product2 WHERE Id = '${id}' AND CreatedDate = TODAY`
    );
    expect(p).toBeTruthy();
    expect(p.IsActive).toBe(true);
  });

  test("TC-47 No tag on a product created more than a month ago (KAN-19)", async ({
    page
  }) => {
    const rows = soql(
      "SELECT Id FROM Product2 WHERE CreatedDate < LAST_N_DAYS:31 AND IsActive = true LIMIT 1"
    );
    test.skip(
      rows.length === 0,
      "No active Product2 older than 31 days exists in the org."
    );
    const oldId = rows[0].Id;
    const hero = await openProduct(page, oldId);
    await expect(hero.frame()).toBeVisible();
    await expect(hero.recentTag()).toHaveCount(0);

    const [p] = soql(
      `SELECT IsActive FROM Product2 WHERE Id = '${oldId}' AND CreatedDate < LAST_N_DAYS:31`
    );
    expect(p.IsActive).toBe(true);
  });

  test("TC-48 Tag sits beside the discount badge without overlap (KAN-19)", async ({
    page
  }) => {
    const hero = await openProduct(page, id);
    const dialog = await editDialog(page, hero);
    const discount = dialog
      .locator(
        'records-record-layout-item[field-label="Discount"] input:visible'
      )
      .first();
    await expect(discount).toBeVisible();
    await discount.fill("10");
    await save(dialog);

    await expect(hero.discountBadge()).toBeVisible();
    await expect(hero.recentTag()).toBeVisible();
    await expect(hero.recentTag()).toHaveClass(
      /product-tag_recent-beside-badge/
    );
    const badge = await hero.discountBadge().boundingBox();
    const tag = await hero.recentTag().boundingBox();
    expect(badge.x + badge.width).toBeLessThanOrEqual(tag.x + 0.5);

    const [p] = soql(`SELECT Discount__c FROM Product2 WHERE Id = '${id}'`);
    expect(p.Discount__c).toBe(10);
  });

  test("TC-49 No tag on an inactive product (KAN-19)", async ({ page }) => {
    const hero = await openProduct(page, id);
    const dialog = await editDialog(page, hero);
    const box = dialog.getByRole("checkbox", { name: "Active" });
    await expect(box).toBeVisible();
    await box.uncheck();
    await save(dialog);

    await expect(hero.ribbon()).toBeVisible();
    await expect(hero.recentTag()).toHaveCount(0);

    const [p] = soql(`SELECT IsActive FROM Product2 WHERE Id = '${id}'`);
    expect(p.IsActive).toBe(false);
  });
});
