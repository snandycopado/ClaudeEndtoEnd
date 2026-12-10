---
paths:
  - "force-app/**/ProductImage*"
  - "force-app/**/productImage*"
  - "force-app/**/Product_Image*"
  - "force-app/**/Product_Record_Page*"
  - "force-app/**/objects/Product2/**"
---

# Product Catalog module (prefix: ProductImage / productImage / Product_Image)

Product record page with product images (KAN-9). Not the Product _integration_ (rules/integrations/product.md).

## Entry points

- FlexiPage `Product_Record_Page` (template `recordHomeSingleColTemplateDesktop`): header = LWC `productImageHero`;
  main = tabs **Details** (`force:detailPanel`), **Product Image** (LWC `productImageUploader`), **Related**.
  Active as the **app default in Boarding Automation** (`actionOverrides` in `applications/Boarding_Automation`, View,
  Large). Other apps keep the standard page unless an admin activates it as org default.
- `productImageHero`: `getRecord` (Name; optional ProductCode, Family, Description, image field) + cacheable
  `ProductImageController.getProductHero` (image files newest first, max 10; Standard Price Book price). Under the price:
  labelled rows **Product Code** and **Product Family** (KAN-10; empty → "—", row hidden when the field is not readable —
  detected by the optional field missing from the getRecord result). No brand line above the name any more. When `Product_Image_Version_Id__c` changes it calls `refreshApex` (how a new upload appears).
  Images load from `/sfc/servlet.shepherd/version/download/<ContentVersionId>`.
  KAN-11: optional `IsActive` → when exactly `false` the image frame gets `image-frame_inactive` (greyscale, 55% opacity) and a
  red diagonal ribbon (label `Product_Inactive_Banner`, also over the placeholder); an always-rendered `role="status"`
  span announces `Product_Inactive_Assistive`. IsActive not readable → no ribbon, no error. LDS refreshes it after Edit/Save.
  KAN-12: optional `AI_Product__c` → pill tag in the top-right of the image frame (`data-id="ai-tag"`): true = "AI Enabled"
  (`product-tag_ai`, brand blue, decorative `utility:einstein`), false = "Traditional Product" (`product-tag_traditional`, grey).
  Field not readable → no tag, no error. Not greyed by the KAN-11 filter; coexists with the ribbon (top-left).
  KAN-13/14/17 RECENTLY LAUNCHED ribbon: **removed by KAN-18**. The App Builder property `recentDays` stays (label
  "... - unused", `@api recentDays`, no effect): Salesforce refuses to remove a design property while the LWC is on a
  Lightning page — removing it needs the component taken off Product_Record_Page first.
  KAN-19: optional `CreatedDate` → an **active** product created within the last calendar month (browser clock; day
  clamped for shorter months, 31 Mar → 28/29 Feb) gets a green pill "Recently Added" in the top-left
  (`product-tag product-tag_recent`, `data-id="recent-tag"`, aria-hidden, SLDS success-base-50). With a discount badge
  it moves right beside it (`product-tag_recent-beside-badge`, left 3.5rem). Inactive → no pill (INACTIVE owns the
  corner). Labels reused: `Product_Recent_Banner` "Recently Added", `Product_Recent_Assistive` "This product was added
  in the last month." `recentDays` is not used (window is a month, not days). The `role="status"` span
  (`data-id="inactive-assistive"`) announces INACTIVE, or for active products the discount and Recently Added texts.
  KAN-15: optional `Discount__c` → active products with a value above 0 (rounded) get a round orange badge in the
  top-left corner triangle (`discount-badge`, `data-id="discount-badge"`, z-index 2, 2.75rem,
  "10%" over label `Product_Discount_Badge` "OFF"; own assistive text `Product_Discount_Assistive` "Discount: {0}%").
  Blank/0/negative, inactive, or no field access → no badge.
  KAN-16: `Name` in a full-width dark band along the bottom edge inside the image frame (`title-band`,
  `data-id="title-band"`, one line with ellipsis, `title` = full name, aria-hidden because the heading already reads it).
  Every product (not greyed when inactive); `.image-frame` has extra bottom padding (+2.25rem) so the band never covers the picture.
- `productImageUploader`: `lightning-file-upload` (png/jpg/jpeg/gif/webp, multiple) links files to the Product, then
  `ProductImageController.setProductImage(productId, last file's documentId)` → `notifyRecordUpdateAvailable`.

## Key objects

- `Product2.Product_Image_Version_Id__c` (Text 18): ContentVersion Id of the current image. Not on the layout.
- `Product2.Discount__c` (Percent 2,0, KAN-15): created by hand in the org; in the repo since KAN-15 (retrieved with
  `Product2-Product Layout`, Product Information left column under Product Code). Product_Image_Manager read + edit,
  Onboarding_Manager read.
- `Product2.AI_Product__c` (Checkbox, default false, KAN-12): AI product flag. On `Product2-Product Layout` (Product
  Information, right column, under Active), edited in place; the layout is in the repo since KAN-12.
- Images are Salesforce Files (ContentDocumentLink to the Product). Never deleted by the feature.
- `ProductImageService` (with sharing, USER_MODE): `getHero`, `setImage` (file must be linked to the product and be an
  image → else `ValidationException`; `update as user`). Price is skipped when the user can't read PricebookEntry.
- Permission sets: **Product_Image_Manager** (uploaders: Product2 Read/Edit, field edit, Pricebook2 read, class, app,
  tab; assigned manually). **Onboarding_Manager** sees the page read-only (field read, Pricebook2 read, class).
  Both grant read on Product2.ProductCode and Product2.Family (KAN-10) and Product2.IsActive (KAN-11). AI_Product__c (KAN-12): Product_Image_Manager read + edit, Onboarding_Manager read.
- Custom labels (`labels/CustomLabels.labels-meta.xml`, category Product_Catalog): Product_Inactive_Banner, Product_Inactive_Assistive, Product_AI_Tag, Product_Traditional_Tag, Product_Recent_Banner and Product_Recent_Assistive (KAN-19 Recently Added tag), Product_Discount_Badge, Product_Discount_Assistive.

## Known limitations

- Rating, reviews, MRP / % off and Specifications / Reviews tabs from the KAN-9 mock-up are not built (no data).
- A non-image file uploaded through the API stays attached; it is only rejected as the product image.
- Price = Standard Price Book only.

## Tests

`ProductImageControllerTest` (developer runs it). E2E (if chosen): `specs/product/product-image.e2e.js`, TC-14..17; `specs/product/product-detail-fields.e2e.js`, TC-18..20; `specs/product/product-inactive-banner.e2e.js`, TC-21..24; KAN-12 proposed TC-25..28; KAN-13 proposed TC-29..32; KAN-14 proposed TC-33..35; KAN-15 proposed TC-36..38; KAN-16 proposed TC-39..41; KAN-17 proposed TC-42..43 (ribbon colour). KAN-13/14/17 TC-29..35, TC-42..43 are obsolete since KAN-18; KAN-18 proposed TC-44..45 (no ribbon, INACTIVE unchanged); KAN-19 proposed TC-46..49 (Recently Added tag).
