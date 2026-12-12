import { createElement } from "lwc";
import AccountSummaryDashboard from "c/accountSummaryDashboard";
import getSummary from "@salesforce/apex/AccountSummaryController.getSummary";
import { NavigationMixin } from "lightning/navigation";
import { refreshApex } from "@salesforce/apex";

jest.mock(
  "@salesforce/apex",
  () => ({ refreshApex: jest.fn(() => Promise.resolve()) }),
  { virtual: true }
);

jest.mock(
  "@salesforce/apex/AccountSummaryController.getSummary",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

jest.mock("lightning/navigation", () => {
  const Navigate = Symbol("Navigate");
  const mockNavigate = jest.fn();
  const MockNavigationMixin = (Base) =>
    class extends Base {
      [Navigate](pageRef) {
        mockNavigate(pageRef);
      }
    };
  MockNavigationMixin.Navigate = Navigate;
  MockNavigationMixin.mockNavigate = mockNavigate;
  return { NavigationMixin: MockNavigationMixin };
});

const ACCOUNT_ID = "001000000000001AAA";
const NOW = Date.now();

const SUMMARY = {
  openOpportunityCount: 3,
  openOpportunityAmount: 4500,
  topDeals: [
    {
      id: "006000000000001AAA",
      name: "Big Deal",
      stageName: "Proposal",
      amount: 3000,
      closeDate: "2026-12-31"
    },
    {
      id: "006000000000002AAA",
      name: "Unpriced Deal",
      stageName: "Prospecting",
      closeDate: "2027-01-15"
    }
  ],
  openCaseCount: 5,
  escalatedCaseCount: 2,
  contactCount: 7,
  lastCommunication: {
    id: "00T000000000001AAA",
    activityType: "Call",
    subject: "Renewal call",
    occurredAt: new Date(
      NOW - 3 * 24 * 60 * 60 * 1000 - 60 * 1000
    ).toISOString(),
    dateOnly: false,
    contactName: "Ana Contact",
    ownerName: "Sam Rep"
  },
  nextActivity: {
    id: "00U000000000001AAA",
    activityType: "Meeting",
    subject: "Quarterly review",
    occurredAt: new Date(NOW + 2 * 24 * 60 * 60 * 1000).toISOString(),
    dateOnly: false
  }
};

// Lets wire emits and re-renders settle (test-only use of a timer).
// eslint-disable-next-line @lwc/lwc/no-async-operation
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function createDashboard() {
  const element = createElement("c-account-summary-dashboard", {
    is: AccountSummaryDashboard
  });
  element.recordId = ACCOUNT_ID;
  document.body.appendChild(element);
  return element;
}

function text(element) {
  return element.shadowRoot.textContent.replace(/\s+/g, " ");
}

function linkWithText(element, label) {
  return Array.from(element.shadowRoot.querySelectorAll("a")).find(
    (a) => a.textContent.trim() === label
  );
}

describe("c-account-summary-dashboard", () => {
  afterEach(() => {
    while (document.body.firstChild)
      document.body.removeChild(document.body.firstChild);
    jest.clearAllMocks();
  });

  it("shows a spinner before data arrives", () => {
    const element = createDashboard();
    expect(
      element.shadowRoot.querySelector("lightning-spinner")
    ).not.toBeNull();
  });

  it("shows the error message when the Apex call fails", async () => {
    const element = createDashboard();
    getSummary.error({ message: "No access" });
    await flush();
    expect(
      element.shadowRoot.querySelector('[role="alert"]').textContent
    ).toContain("No access");
    expect(element.shadowRoot.querySelector("lightning-spinner")).toBeNull();
  });

  it("renders the opportunity, case and contact figures", async () => {
    const element = createDashboard();
    getSummary.emit(SUMMARY);
    await flush();
    const content = text(element);
    expect(content).toContain("Open Opportunities");
    expect(content).toContain("Open Cases");
    expect(content).toContain("2 escalated");
    expect(content).toContain("Contacts");
    const numbers = Array.from(
      element.shadowRoot.querySelectorAll("lightning-formatted-number")
    ).map((n) => n.value);
    expect(numbers).toEqual(expect.arrayContaining([3, 4500, 5, 7]));
  });

  it("lists the top open deals and omits the amount when it is empty", async () => {
    const element = createDashboard();
    getSummary.emit(SUMMARY);
    await flush();
    expect(linkWithText(element, "Big Deal")).toBeDefined();
    expect(linkWithText(element, "Unpriced Deal")).toBeDefined();
    const dealAmounts = Array.from(
      element.shadowRoot.querySelectorAll("li lightning-formatted-number")
    ).map((n) => n.value);
    expect(dealAmounts).toEqual([3000]);
  });

  it("shows the last communication with its relative day", async () => {
    const element = createDashboard();
    getSummary.emit(SUMMARY);
    await flush();
    const content = text(element);
    expect(content).toContain("Renewal call");
    expect(content).toContain("3 days ago");
    expect(content).toContain("Ana Contact · Sam Rep");
    expect(content).toContain("Quarterly review");
  });

  it("shows empty states when there is no communication or activity", async () => {
    const element = createDashboard();
    getSummary.emit({
      ...SUMMARY,
      escalatedCaseCount: 0,
      topDeals: [],
      lastCommunication: null,
      nextActivity: null
    });
    await flush();
    const content = text(element);
    expect(content).toContain("No communication logged");
    expect(content).toContain("Nothing scheduled");
    expect(content).toContain("None escalated");
    expect(content).not.toContain("Top Open Opportunities");
  });

  it("opens the related list when a tile title is clicked", async () => {
    const element = createDashboard();
    getSummary.emit(SUMMARY);
    await flush();
    linkWithText(element, "Open Cases").click();
    expect(NavigationMixin.mockNavigate).toHaveBeenCalledWith({
      type: "standard__recordRelationshipPage",
      attributes: {
        recordId: ACCOUNT_ID,
        objectApiName: "Account",
        relationshipApiName: "Cases",
        actionName: "view"
      }
    });
  });

  it("opens a deal record when its name is clicked", async () => {
    const element = createDashboard();
    getSummary.emit(SUMMARY);
    await flush();
    linkWithText(element, "Big Deal").click();
    expect(NavigationMixin.mockNavigate).toHaveBeenCalledWith({
      type: "standard__recordPage",
      attributes: { recordId: "006000000000001AAA", actionName: "view" }
    });
  });

  it("refreshes the Apex result when the refresh button is clicked", async () => {
    const element = createDashboard();
    getSummary.emit(SUMMARY);
    await flush();
    element.shadowRoot.querySelector("lightning-button-icon").click();
    await flush();
    expect(refreshApex).toHaveBeenCalledTimes(1);
  });
});
