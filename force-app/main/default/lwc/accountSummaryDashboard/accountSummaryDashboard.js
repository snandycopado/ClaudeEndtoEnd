import { LightningElement, api, wire } from "lwc";
import { NavigationMixin } from "lightning/navigation";
import { refreshApex } from "@salesforce/apex";
import { getRecord, getFieldValue } from "lightning/uiRecordApi";
import { ShowToastEvent } from "lightning/platformShowToastEvent";
import getSummary from "@salesforce/apex/AccountSummaryController.getSummary";
import LAST_MODIFIED_FIELD from "@salesforce/schema/Account.LastModifiedDate";

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const ICONS = {
  Call: "standard:log_a_call",
  Email: "standard:email",
  Meeting: "standard:event",
  Task: "standard:task"
};

function reduceError(error) {
  if (!error) return "Unknown error";
  if (Array.isArray(error.body))
    return error.body.map((e) => e.message).join(", ");
  return error.body?.message || error.message || "Unknown error";
}

/** "Today", "Yesterday", "N days ago" (or "Tomorrow" / "In N days") for a past or future timestamp. */
function relativeDayLabel(value) {
  const days = Math.floor(
    (Date.now() - new Date(value).getTime()) / MS_PER_DAY
  );
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days > 1) return `${days} days ago`;
  if (days === -1) return "Tomorrow";
  return `In ${Math.abs(days)} days`;
}

export default class AccountSummaryDashboard extends NavigationMixin(
  LightningElement
) {
  @api recordId;

  summary;
  error;
  isLoading = true;
  wiredSummaryResult;
  lastModifiedSignature;

  @wire(getSummary, { accountId: "$recordId" })
  wiredSummary(result) {
    this.wiredSummaryResult = result;
    const { data, error } = result;
    if (data) {
      this.summary = data;
      this.error = undefined;
      this.isLoading = false;
    } else if (error) {
      this.summary = undefined;
      this.error = reduceError(error);
      this.isLoading = false;
    }
  }

  // The Account being edited may change what the summary shows; reload the cached Apex result when it does.
  @wire(getRecord, { recordId: "$recordId", fields: [LAST_MODIFIED_FIELD] })
  wiredAccount({ data }) {
    if (!data) return;
    const signature = getFieldValue(data, LAST_MODIFIED_FIELD);
    if (
      this.lastModifiedSignature !== undefined &&
      signature !== this.lastModifiedSignature
    ) {
      this.refresh();
    }
    this.lastModifiedSignature = signature;
  }

  // ------------------------------------------------------------------ view model

  get hasSummary() {
    return Boolean(this.summary);
  }

  get openOpportunityCount() {
    return this.summary.openOpportunityCount;
  }

  get openOpportunityAmount() {
    return this.summary.openOpportunityAmount;
  }

  get openCaseCount() {
    return this.summary.openCaseCount;
  }

  get hasEscalatedCases() {
    return this.summary.escalatedCaseCount > 0;
  }

  get escalatedCaseLabel() {
    return `${this.summary.escalatedCaseCount} escalated`;
  }

  get contactCount() {
    return this.summary.contactCount;
  }

  get hasDeals() {
    return this.summary.topDeals?.length > 0;
  }

  get deals() {
    return (this.summary.topDeals || []).map((d) => ({
      id: d.id,
      name: d.name,
      linkTitle: `Open ${d.name}`,
      stageName: d.stageName,
      amount: d.amount,
      hasAmount: d.amount !== null && d.amount !== undefined,
      closeDate: d.closeDate
    }));
  }

  get lastCommunication() {
    return this.activityView(this.summary.lastCommunication);
  }

  get nextActivity() {
    return this.activityView(this.summary.nextActivity);
  }

  activityView(activity) {
    if (!activity) return undefined;
    const who = [activity.contactName, activity.ownerName]
      .filter(Boolean)
      .join(" · ");
    return {
      id: activity.id,
      iconName: ICONS[activity.activityType] || ICONS.Task,
      typeLabel: activity.activityType,
      subject: activity.subject || "(no subject)",
      linkTitle: `Open ${activity.subject || activity.activityType}`,
      occurredAt: activity.occurredAt,
      dateOnly: activity.dateOnly === true,
      dayLabel: relativeDayLabel(activity.occurredAt),
      who
    };
  }

  // ------------------------------------------------------------------ actions

  refresh() {
    if (!this.wiredSummaryResult) return Promise.resolve();
    return refreshApex(this.wiredSummaryResult).catch((error) => {
      this.dispatchEvent(
        new ShowToastEvent({
          title: "Could not refresh the account summary",
          message: reduceError(error),
          variant: "error"
        })
      );
    });
  }

  handleRefresh() {
    return this.refresh();
  }

  handleOpenRelated(event) {
    event.preventDefault();
    this[NavigationMixin.Navigate]({
      type: "standard__recordRelationshipPage",
      attributes: {
        recordId: this.recordId,
        objectApiName: "Account",
        relationshipApiName: event.currentTarget.dataset.relationship,
        actionName: "view"
      }
    });
  }

  handleOpenRecord(event) {
    event.preventDefault();
    this[NavigationMixin.Navigate]({
      type: "standard__recordPage",
      attributes: {
        recordId: event.currentTarget.dataset.id,
        actionName: "view"
      }
    });
  }
}
