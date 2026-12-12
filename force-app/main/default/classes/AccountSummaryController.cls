/** Apex controller for the accountSummaryDashboard LWC. Runs in user mode: respects the user's CRUD/FLS/sharing,
 *  so every figure only counts records the running user can see. */
public with sharing class AccountSummaryController {
  private static final String CLASS_NAME = 'AccountSummaryController';
  private static final Integer TOP_DEAL_LIMIT = 3;
  // A "communication" is a completed Call or Email. Completed to-dos (TaskSubtype 'Task') are not customer contact.
  private static final Set<String> COMMUNICATION_SUBTYPES = new Set<String>{
    'Call',
    'Email'
  };

  public class AccountSummary {
    @AuraEnabled
    public Integer openOpportunityCount = 0;
    @AuraEnabled
    public Decimal openOpportunityAmount = 0;
    @AuraEnabled
    public List<Deal> topDeals = new List<Deal>();
    @AuraEnabled
    public Integer openCaseCount = 0;
    @AuraEnabled
    public Integer escalatedCaseCount = 0;
    @AuraEnabled
    public Integer contactCount = 0;
    @AuraEnabled
    public ActivityInfo lastCommunication;
    @AuraEnabled
    public ActivityInfo nextActivity;
  }

  public class Deal {
    @AuraEnabled
    public Id id;
    @AuraEnabled
    public String name;
    @AuraEnabled
    public String stageName;
    @AuraEnabled
    public Decimal amount;
    @AuraEnabled
    public Date closeDate;
  }

  public class ActivityInfo {
    @AuraEnabled
    public Id id;
    /** Call, Email, Meeting or Task */
    @AuraEnabled
    public String activityType;
    @AuraEnabled
    public String subject;
    @AuraEnabled
    public DateTime occurredAt;
    /** True when only the date is meaningful (a Task has a due date but no time). */
    @AuraEnabled
    public Boolean dateOnly = false;
    @AuraEnabled
    public String contactName;
    @AuraEnabled
    public String ownerName;
  }

  @AuraEnabled(cacheable=true)
  public static AccountSummary getSummary(Id accountId) {
    if (accountId == null) {
      throw auraException('An Account Id is required.');
    }
    try {
      AccountSummary summary = new AccountSummary();
      loadOpportunities(accountId, summary);
      loadCases(accountId, summary);
      summary.contactCount = [
        SELECT COUNT()
        FROM Contact
        WHERE AccountId = :accountId
        WITH USER_MODE
      ];
      summary.lastCommunication = latest(
        lastCompletedTask(accountId),
        lastPastEvent(accountId)
      );
      summary.nextActivity = earliest(
        nextOpenTask(accountId),
        nextUpcomingEvent(accountId)
      );
      return summary;
    } catch (Exception ex) {
      throw toAuraException(ex, 'getSummary', accountId);
    }
  }

  // ------------------------------------------------------------------ opportunities and cases

  private static void loadOpportunities(Id accountId, AccountSummary summary) {
    AggregateResult totals = [
      SELECT COUNT(Id) cnt, SUM(Amount) total
      FROM Opportunity
      WHERE AccountId = :accountId AND IsClosed = FALSE
      WITH USER_MODE
    ];
    summary.openOpportunityCount = (Integer) totals.get('cnt');
    Decimal total = (Decimal) totals.get('total');
    summary.openOpportunityAmount = total == null ? 0 : total;

    for (Opportunity opp : [
      SELECT Id, Name, StageName, Amount, CloseDate
      FROM Opportunity
      WHERE AccountId = :accountId AND IsClosed = FALSE
      WITH USER_MODE
      ORDER BY Amount DESC NULLS LAST, CloseDate ASC
      LIMIT :TOP_DEAL_LIMIT
    ]) {
      Deal deal = new Deal();
      deal.id = opp.Id;
      deal.name = opp.Name;
      deal.stageName = opp.StageName;
      deal.amount = opp.Amount;
      deal.closeDate = opp.CloseDate;
      summary.topDeals.add(deal);
    }
  }

  private static void loadCases(Id accountId, AccountSummary summary) {
    summary.openCaseCount = [
      SELECT COUNT()
      FROM Case
      WHERE AccountId = :accountId AND IsClosed = FALSE
      WITH USER_MODE
    ];
    summary.escalatedCaseCount = [
      SELECT COUNT()
      FROM Case
      WHERE AccountId = :accountId AND IsClosed = FALSE AND IsEscalated = TRUE
      WITH USER_MODE
    ];
  }

  // ------------------------------------------------------------------ activities

  private static ActivityInfo lastCompletedTask(Id accountId) {
    List<Task> tasks = [
      SELECT
        Id,
        Subject,
        TaskSubtype,
        CompletedDateTime,
        LastModifiedDate,
        Who.Name,
        Owner.Name
      FROM Task
      WHERE
        AccountId = :accountId
        AND IsClosed = TRUE
        AND TaskSubtype IN :COMMUNICATION_SUBTYPES
      WITH USER_MODE
      ORDER BY CompletedDateTime DESC NULLS LAST, LastModifiedDate DESC
      LIMIT 1
    ];
    if (tasks.isEmpty()) {
      return null;
    }
    Task t = tasks[0];
    ActivityInfo info = newInfo(t.Id, t.TaskSubtype, t.Subject);
    // CompletedDateTime can be empty on tasks created before it was tracked.
    info.occurredAt = t.CompletedDateTime != null
      ? t.CompletedDateTime
      : t.LastModifiedDate;
    info.contactName = t.Who?.Name;
    info.ownerName = t.Owner?.Name;
    return info;
  }

  private static ActivityInfo lastPastEvent(Id accountId) {
    DateTime now = System.now();
    List<Event> events = [
      SELECT Id, Subject, EndDateTime, Who.Name, Owner.Name
      FROM Event
      WHERE AccountId = :accountId AND EndDateTime <= :now
      WITH USER_MODE
      ORDER BY EndDateTime DESC
      LIMIT 1
    ];
    if (events.isEmpty()) {
      return null;
    }
    Event e = events[0];
    ActivityInfo info = newInfo(e.Id, 'Meeting', e.Subject);
    info.occurredAt = e.EndDateTime;
    info.contactName = e.Who?.Name;
    info.ownerName = e.Owner?.Name;
    return info;
  }

  private static ActivityInfo nextOpenTask(Id accountId) {
    Date today = System.today();
    List<Task> tasks = [
      SELECT Id, Subject, ActivityDate, Who.Name, Owner.Name
      FROM Task
      WHERE
        AccountId = :accountId
        AND IsClosed = FALSE
        AND ActivityDate >= :today
      WITH USER_MODE
      ORDER BY ActivityDate ASC
      LIMIT 1
    ];
    if (tasks.isEmpty()) {
      return null;
    }
    Task t = tasks[0];
    ActivityInfo info = newInfo(t.Id, 'Task', t.Subject);
    // A Task has a due date only. Noon GMT keeps the same calendar day in nearly every time zone.
    info.occurredAt = DateTime.newInstanceGmt(
      t.ActivityDate,
      Time.newInstance(12, 0, 0, 0)
    );
    info.dateOnly = true;
    info.contactName = t.Who?.Name;
    info.ownerName = t.Owner?.Name;
    return info;
  }

  private static ActivityInfo nextUpcomingEvent(Id accountId) {
    DateTime now = System.now();
    List<Event> events = [
      SELECT Id, Subject, StartDateTime, Who.Name, Owner.Name
      FROM Event
      WHERE AccountId = :accountId AND StartDateTime >= :now
      WITH USER_MODE
      ORDER BY StartDateTime ASC
      LIMIT 1
    ];
    if (events.isEmpty()) {
      return null;
    }
    Event e = events[0];
    ActivityInfo info = newInfo(e.Id, 'Meeting', e.Subject);
    info.occurredAt = e.StartDateTime;
    info.contactName = e.Who?.Name;
    info.ownerName = e.Owner?.Name;
    return info;
  }

  private static ActivityInfo newInfo(
    Id recordId,
    String activityType,
    String subject
  ) {
    ActivityInfo info = new ActivityInfo();
    info.id = recordId;
    info.activityType = activityType;
    info.subject = subject;
    return info;
  }

  private static ActivityInfo latest(ActivityInfo a, ActivityInfo b) {
    if (a == null) {
      return b;
    }
    if (b == null) {
      return a;
    }
    return a.occurredAt >= b.occurredAt ? a : b;
  }

  private static ActivityInfo earliest(ActivityInfo a, ActivityInfo b) {
    if (a == null) {
      return b;
    }
    if (b == null) {
      return a;
    }
    return a.occurredAt <= b.occurredAt ? a : b;
  }

  // ------------------------------------------------------------------ errors

  private static AuraHandledException toAuraException(
    Exception ex,
    String method,
    Id accountId
  ) {
    AppLogger.error(ex, CLASS_NAME, method, accountId);
    AppLogger.save();
    return auraException(ex.getMessage());
  }

  /** setMessage is required: without it getMessage() returns a generic "Script-thrown exception". */
  private static AuraHandledException auraException(String message) {
    AuraHandledException auraEx = new AuraHandledException(message);
    auraEx.setMessage(message);
    return auraEx;
  }
}
