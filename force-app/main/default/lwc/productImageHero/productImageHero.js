import { LightningElement, api, wire } from "lwc";
import {
  getRecord,
  getFieldValue,
  getFieldDisplayValue
} from "lightning/uiRecordApi";
import { getObjectInfo } from "lightning/uiObjectInfoApi";
import { NavigationMixin } from "lightning/navigation";
import { refreshApex } from "@salesforce/apex";
import PRODUCT_OBJECT from "@salesforce/schema/Product2";
import getProductHero from "@salesforce/apex/ProductImageController.getProductHero";
import NAME_FIELD from "@salesforce/schema/Product2.Name";
import FAMILY_FIELD from "@salesforce/schema/Product2.Family";
import CODE_FIELD from "@salesforce/schema/Product2.ProductCode";
import DESCRIPTION_FIELD from "@salesforce/schema/Product2.Description";
import IMAGE_FIELD from "@salesforce/schema/Product2.Product_Image_Version_Id__c";
import IS_ACTIVE_FIELD from "@salesforce/schema/Product2.IsActive";
import INACTIVE_BANNER_LABEL from "@salesforce/label/c.Product_Inactive_Banner";
import INACTIVE_ASSISTIVE_LABEL from "@salesforce/label/c.Product_Inactive_Assistive";
import AI_PRODUCT_FIELD from "@salesforce/schema/Product2.AI_Product__c";
import AI_TAG_LABEL from "@salesforce/label/c.Product_AI_Tag";
import TRADITIONAL_TAG_LABEL from "@salesforce/label/c.Product_Traditional_Tag";
import DISCOUNT_FIELD from "@salesforce/schema/Product2.Discount__c";
import DISCOUNT_BADGE_LABEL from "@salesforce/label/c.Product_Discount_Badge";
import DISCOUNT_ASSISTIVE_LABEL from "@salesforce/label/c.Product_Discount_Assistive";
import CREATED_DATE_FIELD from "@salesforce/schema/Product2.CreatedDate";
import RECENT_TAG_LABEL from "@salesforce/label/c.Product_Recent_Banner";
import RECENT_ASSISTIVE_LABEL from "@salesforce/label/c.Product_Recent_Assistive";

const EMPTY_VALUE = "—";
// KAN-10: labelled rows under the price, in this order.
const DETAIL_FIELDS = [
  { label: "Product Code", field: CODE_FIELD },
  { label: "Product Family", field: FAMILY_FIELD }
];

const IMAGE_URL = "/sfc/servlet.shepherd/version/download/";

function reduceError(error) {
  if (!error) return "Unknown error";
  if (Array.isArray(error.body))
    return error.body.map((e) => e.message).join(", ");
  return error.body?.message || error.message || "Unknown error";
}

/**
 * KAN-9 / KAN-10 / KAN-11: top section of the Product record page. Image gallery on the left; name, standard price,
 * Product Code, Product Family and description on the right. Refreshes the gallery when Product_Image_Version_Id__c changes (a new upload).
 * KAN-11: inactive products (IsActive = false) get an "INACTIVE" ribbon over the image frame and a greyed-out image.
 * KAN-12: an "AI Enabled" / "Traditional Product" tag (AI_Product__c) in the top-right corner of the image frame.
 * KAN-13/KAN-14/KAN-17: "RECENTLY LAUNCHED" ribbon; removed by KAN-18 (its App Builder property stays, unused).
 * KAN-15: active products with Discount__c above 0 get a round "10% / OFF" badge in the top-left corner triangle.
 * KAN-16: the product name in a dark band along the bottom of the image frame (reuses the `name` getter).
 * KAN-19: active products created within the last calendar month get a green "Recently Added" pill in the top-left
 * corner (next to the discount badge when there is one).
 */
export default class ProductImageHero extends NavigationMixin(
  LightningElement
) {
  @api recordId;

  /**
   * KAN-18: no effect. Was the Recently Launched window (KAN-13); Salesforce won't remove an App Builder property
   * while the component is on a Lightning page, so the public property stays to match js-meta.xml.
   * KAN-19 does not use it either: its window is one calendar month, not a number of days.
   */
  @api recentDays = 30;

  /**
   * KAN-10: this page has no standard highlights panel (the hero replaces it), so the record Edit action lives here.
   * Shown only when the user can edit Products; opens the standard edit dialog.
   */
  canEdit = false;

  @wire(getObjectInfo, { objectApiName: PRODUCT_OBJECT })
  wiredObjectInfo({ data }) {
    if (data) {
      this.canEdit = data.updateable === true;
    }
  }

  handleEdit() {
    this[NavigationMixin.Navigate]({
      type: "standard__recordPage",
      attributes: {
        recordId: this.recordId,
        objectApiName: "Product2",
        actionName: "edit"
      }
    });
  }

  product;
  hero;
  recordError;
  heroError;
  wiredHeroResult;
  lastImageId;
  index = 0;

  @wire(getRecord, {
    recordId: "$recordId",
    fields: [NAME_FIELD],
    optionalFields: [
      CODE_FIELD,
      FAMILY_FIELD,
      DESCRIPTION_FIELD,
      IMAGE_FIELD,
      IS_ACTIVE_FIELD,
      AI_PRODUCT_FIELD,
      DISCOUNT_FIELD,
      CREATED_DATE_FIELD
    ]
  })
  wiredProduct({ data, error }) {
    if (data) {
      this.product = data;
      this.recordError = undefined;
      const imageId = getFieldValue(data, IMAGE_FIELD);
      // The image field changes after an upload on the Product Image tab: reload the cached gallery.
      if (this.lastImageId !== undefined && imageId !== this.lastImageId) {
        this.index = 0;
        refreshApex(this.wiredHeroResult).catch((refreshError) => {
          this.heroError = reduceError(refreshError);
        });
      }
      this.lastImageId = imageId;
    } else if (error) {
      this.recordError = reduceError(error);
    }
  }

  @wire(getProductHero, { productId: "$recordId" })
  wiredHero(result) {
    this.wiredHeroResult = result;
    if (result.data) {
      this.hero = result.data;
      this.heroError = undefined;
      if (this.index >= this.images.length) this.index = 0;
    } else if (result.error) {
      this.heroError = reduceError(result.error);
    }
  }

  get isLoading() {
    return !this.errorMessage && (!this.product || !this.hero);
  }

  get errorMessage() {
    return this.recordError || this.heroError;
  }

  get name() {
    return this.product ? getFieldValue(this.product, NAME_FIELD) : "";
  }

  /**
   * Product Code and Product Family rows (KAN-10). A field the user cannot read is not in the record returned by
   * getRecord (optional field), so its row is hidden; an empty value shows a dash.
   */
  get detailRows() {
    if (!this.product) return [];
    return DETAIL_FIELDS.filter(
      ({ field }) => this.product.fields[field.fieldApiName] !== undefined
    ).map(({ label, field }) => ({
      labelKey: `${field.fieldApiName}-label`,
      valueKey: `${field.fieldApiName}-value`,
      field: field.fieldApiName,
      label,
      // Display value = picklist label (Family), as the standard UI shows it.
      value:
        getFieldDisplayValue(this.product, field) ??
        getFieldValue(this.product, field) ??
        EMPTY_VALUE
    }));
  }

  labels = {
    inactiveBanner: INACTIVE_BANNER_LABEL,
    inactiveAssistive: INACTIVE_ASSISTIVE_LABEL,
    aiTag: AI_TAG_LABEL,
    traditionalTag: TRADITIONAL_TAG_LABEL,
    discountBadge: DISCOUNT_BADGE_LABEL,
    discountAssistive: DISCOUNT_ASSISTIVE_LABEL,
    recentTag: RECENT_TAG_LABEL,
    recentAssistive: RECENT_ASSISTIVE_LABEL
  };

  /**
   * KAN-19: true for an active product created within the last calendar month (created 10 Nov 09:00 → true until
   * 10 Dec 09:00, browser clock). Inactive, no record yet, or CreatedDate missing/invalid → false: no tag, no error.
   */
  get isRecentlyAdded() {
    if (!this.product || this.isInactive) return false;
    const created = getFieldValue(this.product, CREATED_DATE_FIELD);
    if (!created) return false;
    const createdAt = new Date(created);
    if (Number.isNaN(createdAt.getTime())) return false;
    // One calendar month back, clamped to the last day of a shorter month (31 Mar → 28/29 Feb, not 3 Mar).
    const cutoff = new Date();
    const day = cutoff.getDate();
    cutoff.setDate(1);
    cutoff.setMonth(cutoff.getMonth() - 1);
    const lastDay = new Date(
      cutoff.getFullYear(),
      cutoff.getMonth() + 1,
      0
    ).getDate();
    cutoff.setDate(Math.min(day, lastDay));
    return createdAt >= cutoff;
  }

  /** KAN-19: the pill moves to the right of the discount badge when both are shown (same corner). */
  get recentTagClass() {
    return this.showDiscount
      ? "product-tag product-tag_recent product-tag_recent-beside-badge"
      : "product-tag product-tag_recent";
  }

  /**
   * KAN-15: Discount__c as a whole number above 0, else null. Blank, 0, negative, or the field missing from the
   * record (no field access; optional field) → null: no badge, no error.
   */
  get discountPercent() {
    if (!this.product) return null;
    const value = Number(getFieldValue(this.product, DISCOUNT_FIELD));
    if (!Number.isFinite(value)) return null;
    const rounded = Math.round(value);
    return rounded > 0 ? rounded : null;
  }

  /** KAN-15: badge only for active products (an inactive product can't be sold). */
  get showDiscount() {
    return !this.isInactive && this.discountPercent !== null;
  }

  get discountAssistiveText() {
    return this.labels.discountAssistive.replace(
      "{0}",
      String(this.discountPercent)
    );
  }

  /**
   * KAN-12: "AI Enabled" or "Traditional Product" tag in the top-right corner of the image frame.
   * null when the user cannot read AI_Product__c (optional field missing from the record): no tag, no error.
   */
  get aiTag() {
    if (
      !this.product ||
      this.product.fields[AI_PRODUCT_FIELD.fieldApiName] === undefined
    ) {
      return null;
    }
    const isAi = getFieldValue(this.product, AI_PRODUCT_FIELD) === true;
    return {
      isAi,
      label: isAi ? this.labels.aiTag : this.labels.traditionalTag,
      className: isAi
        ? "product-tag product-tag_ai"
        : "product-tag product-tag_traditional"
    };
  }

  /**
   * KAN-11: true only when IsActive is exactly false. A user who cannot read IsActive gets no value
   * (optional field missing from the record), so no ribbon and no error.
   */
  get isInactive() {
    return (
      !!this.product && getFieldValue(this.product, IS_ACTIVE_FIELD) === false
    );
  }

  /**
   * Text of the always-rendered status live region: Inactive (KAN-11), otherwise the discount (KAN-15) and Recently
   * Added (KAN-19), so a change after Edit/Save is announced.
   */
  get inactiveAssistiveText() {
    if (this.isInactive) return this.labels.inactiveAssistive;
    return [
      this.showDiscount ? this.discountAssistiveText : "",
      this.isRecentlyAdded ? this.labels.recentAssistive : ""
    ]
      .filter(Boolean)
      .join(" ");
  }

  get imageFrameClass() {
    return this.isInactive
      ? "image-frame image-frame_inactive slds-align_absolute-center"
      : "image-frame slds-align_absolute-center";
  }

  get hasDetailRows() {
    return this.detailRows.length > 0;
  }

  get description() {
    return this.product ? getFieldValue(this.product, DESCRIPTION_FIELD) : null;
  }

  /** Gallery images; the saved product image (Product_Image_Version_Id__c) always comes first. */
  get images() {
    const images = this.hero?.images || [];
    const primaryId = this.lastImageId;
    const primary = images.find((image) => image.versionId === primaryId);
    return primary
      ? [primary, ...images.filter((image) => image !== primary)]
      : images;
  }

  get hasImages() {
    return this.images.length > 0;
  }

  get hasMany() {
    return this.images.length > 1;
  }

  get currentImage() {
    return this.images[this.index];
  }

  get currentImageUrl() {
    return this.currentImage ? IMAGE_URL + this.currentImage.versionId : "";
  }

  get currentAlt() {
    return `${this.name} - image ${this.index + 1} of ${this.images.length}`;
  }

  get hasPrice() {
    return this.hero?.price !== null && this.hero?.price !== undefined;
  }

  get price() {
    return this.hero?.price;
  }

  get dots() {
    return this.images.map((image, i) => ({
      key: image.versionId,
      index: i,
      label: `Show image ${i + 1} of ${this.images.length}`,
      current: i === this.index ? "true" : "false",
      className: i === this.index ? "dot dot_active" : "dot"
    }));
  }

  handlePrevious() {
    this.index = (this.index - 1 + this.images.length) % this.images.length;
  }

  handleNext() {
    this.index = (this.index + 1) % this.images.length;
  }

  handleDot(event) {
    this.index = Number(event.currentTarget.dataset.index);
  }
}
