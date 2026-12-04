// KAN-16: product name band along the bottom of the product image (c-product-image-hero).
const { test, expect } = require("@playwright/test");
const sf = require("../../lib/salesforce");
const { soql } = require("../../lib/org");
const { uniqueName } = require("../../lib/test-data");
const { ProductHero } = require("../../pages/product-hero");

const APP = "Boarding Automation";

async function editViaDialog(page, hero, change) {
  await hero.editButton().click();
  const dialog = page
    .getByRole("dialog")
    .filter({ has: page.locator('button[name="SaveEdit"]') });
  await expect(dialog).toBeVisible();
  await change(dialog);
  await dialog.locator('button[name="SaveEdit"]').click();
  await expect(dialog).toBeHidden();
}

test.describe.serial("Product title band (KAN-16)", () => {
  let id;
  let name;

  test("TC-39 Title band shows the name along the bottom of the image frame (KAN-16)", async ({
    page
  }) => {
    name = uniqueName("Product");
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
    const band = hero.titleBand();
    await expect(band).toBeVisible();
    expect(await band.evaluate((e) => e.textContent.trim())).toBe(name);

    const frameBox = await hero.frame().boundingBox();
    const bandBox = await band.boundingBox();
    expect(bandBox.x).toBeGreaterThanOrEqual(frameBox.x - 1);
    expect(bandBox.x + bandBox.width).toBeLessThanOrEqual(
      frameBox.x + frameBox.width + 1
    );
    expect(bandBox.y).toBeGreaterThanOrEqual(frameBox.y - 1);
    expect(bandBox.y + bandBox.height).toBeLessThanOrEqual(
      frameBox.y + frameBox.height + 1
    );
    expect(
      Math.abs(bandBox.y + bandBox.height - (frameBox.y + frameBox.height))
    ).toBeLessThanOrEqual(4);

    const ph = hero.placeholder();
    await expect(ph.first()).toBeVisible();
    const phBox = await ph.first().boundingBox();
    expect(phBox.y + phBox.height).toBeLessThanOrEqual(bandBox.y + 1);

    const [p] = soql(`SELECT Name, IsActive FROM Product2 WHERE Id = '${id}'`);
    expect(p.Name).toBe(name);
    expect(p.IsActive).toBe(true);
  });

  test("TC-40 Long name updates the band without reload and stays on one line (KAN-16)", async ({
    page
  }) => {
    await page.goto(`${sf.baseUrl()}/lightning/r/Product2/${id}/view`);
    await sf.waitForLightning(page);
    const hero = new ProductHero(page);
    await expect(hero.root).toBeVisible({ timeout: 60_000 });

    const longName =
      `${uniqueName("LongProduct")}-${"Very long product name ".repeat(6)}`
        .slice(0, 120)
        .trim();
    expect(longName.length).toBeGreaterThan(100);
    await editViaDialog(page, hero, (dialog) =>
      sf.fillField(dialog, "Product Name", longName)
    );

    const band = hero.titleBand();
    await expect
      .poll(() => band.evaluate((e) => e.textContent.trim()))
      .toBe(longName);
    await expect(band).toHaveAttribute("title", longName);
    const m = await band.evaluate((e) => ({
      h: e.getBoundingClientRect().height,
      rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
      truncated: e.scrollWidth > e.clientWidth,
      ws: getComputedStyle(e).whiteSpace
    }));
    expect(m.ws).toBe("nowrap");
    expect(m.h).toBeLessThan(3 * m.rem);
    expect(m.truncated).toBe(true);

    const [p] = soql(`SELECT Name FROM Product2 WHERE Id = '${id}'`);
    expect(p.Name).toBe(longName);
    name = longName;
  });

  test("TC-41 Inactive product keeps the title band, not greyed out (KAN-16)", async ({
    page
  }) => {
    await page.goto(`${sf.baseUrl()}/lightning/r/Product2/${id}/view`);
    await sf.waitForLightning(page);
    const hero = new ProductHero(page);
    await expect(hero.root).toBeVisible({ timeout: 60_000 });
    await editViaDialog(page, hero, async (dialog) => {
      const box = dialog.getByRole("checkbox", { name: "Active" });
      await expect(box).toBeVisible();
      await box.uncheck();
    });

    await expect(hero.ribbon()).toBeVisible();
    const band = hero.titleBand();
    await expect(band).toBeVisible();
    expect(await band.evaluate((e) => getComputedStyle(e).filter)).toBe("none");

    const [p] = soql(`SELECT IsActive FROM Product2 WHERE Id = '${id}'`);
    expect(p.IsActive).toBe(false);
  });
});
