@IsTest
private class AccountSummaryControllerTest {
  private static String openStage() {
    return [
      SELECT MasterLabel
      FROM OpportunityStage
      WHERE IsClosed = FALSE AND IsActive = TRUE
      LIMIT 1
    ]
    .MasterLabel;
  }

  private static String closedStage() {
    return [
      SELECT MasterLabel
      FROM OpportunityStage
      WHERE IsClosed = TRUE AND IsActive = TRUE
      LIMIT 1
    ]
    .MasterLabel;
  }

  private static String openCaseStatus() {
    return [SELECT MasterLabel FROM CaseStatus WHERE IsClosed = FALSE LIMIT 1]
    .MasterLabel;
  }

  private static String closedCaseStatus() {
    return [SELECT MasterLabel FROM CaseStatus WHERE IsClosed = TRUE LIMIT 1]
    .MasterLabel;
  }

  private static String closedTaskStatus() {
    return [SELECT MasterLabel FROM TaskStatus WHERE IsClosed = TRUE LIMIT 1]
    .MasterLabel;
  }

  private static Opportunity opp(
    Id accountId,
    String name,
    Decimal amount,
    String stage
  ) {
    return new Opportunity(
      AccountId = accountId,
      Name = name,
      Amount = amount,
      StageName = stage,
      CloseDate = System.today().addDays(30)
    );
  }

  private static Task completedTask(
    Id accountId,
    String subtype,
    String subject
  ) {
    return new Task(
      WhatId = accountId,
      Subject = subject,
      TaskSubtype = subtype,
      Status = closedTaskStatus()
    );
  }

  private static Event pastEvent(Id accountId, String subject) {
    DateTime endsAt = System.now().addDays(-2);
    return new Event(
      WhatId = accountId,
      Subject = subject,
      StartDateTime = endsAt.addHours(-1),
      EndDateTime = endsAt
    );
  }

  private static Account newAccount() {
    Account acct = new Account(Name = 'Summary Test Account');
    insert acct;
    return acct;
  }

  @IsTest
  static void emptyAccountReturnsZeroesAndNoActivity() {
    Account acct = newAccount();

    Test.startTest();
    AccountSummaryController.AccountSummary summary = AccountSummaryController.getSummary(
      acct.Id
    );
    Test.stopTest();

    Assert.areEqual(0, summary.openOpportunityCount);
    Assert.areEqual(0, summary.openOpportunityAmount);
    Assert.isTrue(summary.topDeals.isEmpty());
    Assert.areEqual(0, summary.openCaseCount);
    Assert.areEqual(0, summary.escalatedCaseCount);
    Assert.areEqual(0, summary.contactCount);
    Assert.isNull(summary.lastCommunication);
    Assert.isNull(summary.nextActivity);
  }

  @IsTest
  static void countsOnlyOpenOpportunitiesAndRanksTopDeals() {
    Account acct = newAccount();
    insert new List<Opportunity>{
      opp(acct.Id, 'Small', 100, openStage()),
      opp(acct.Id, 'Large', 250, openStage()),
      opp(acct.Id, 'Medium', 150, openStage()),
      opp(acct.Id, 'Tiny', 10, openStage()),
      opp(acct.Id, 'Closed', 999, closedStage())
    };

    AccountSummaryController.AccountSummary summary = AccountSummaryController.getSummary(
      acct.Id
    );

    Assert.areEqual(
      4,
      summary.openOpportunityCount,
      'Closed deals are excluded'
    );
    Assert.areEqual(510, summary.openOpportunityAmount);
    Assert.areEqual(
      3,
      summary.topDeals.size(),
      'Only the top three are returned'
    );
    Assert.areEqual('Large', summary.topDeals[0].name);
    Assert.areEqual('Medium', summary.topDeals[1].name);
    Assert.areEqual('Small', summary.topDeals[2].name);
  }

  @IsTest
  static void aggregatesStayCorrectAtBulkVolume() {
    Account acct = newAccount();
    String stage = openStage();
    List<Opportunity> opps = new List<Opportunity>();
    for (Integer i = 0; i < 201; i++) {
      opps.add(opp(acct.Id, 'Bulk ' + i, 1, stage));
    }
    insert opps;

    AccountSummaryController.AccountSummary summary = AccountSummaryController.getSummary(
      acct.Id
    );

    Assert.areEqual(201, summary.openOpportunityCount);
    Assert.areEqual(201, summary.openOpportunityAmount);
    Assert.areEqual(3, summary.topDeals.size());
  }

  @IsTest
  static void countsOpenAndEscalatedCasesAndContacts() {
    Account acct = newAccount();
    insert new List<Case>{
      new Case(
        AccountId = acct.Id,
        Subject = 'Open',
        Status = openCaseStatus()
      ),
      new Case(
        AccountId = acct.Id,
        Subject = 'Escalated',
        Status = openCaseStatus(),
        IsEscalated = true
      ),
      new Case(
        AccountId = acct.Id,
        Subject = 'Done',
        Status = closedCaseStatus()
      )
    };
    insert new List<Contact>{
      new Contact(AccountId = acct.Id, LastName = 'One'),
      new Contact(AccountId = acct.Id, LastName = 'Two')
    };

    AccountSummaryController.AccountSummary summary = AccountSummaryController.getSummary(
      acct.Id
    );

    Assert.areEqual(2, summary.openCaseCount, 'Closed cases are excluded');
    Assert.areEqual(1, summary.escalatedCaseCount);
    Assert.areEqual(2, summary.contactCount);
  }

  @IsTest
  static void lastCommunicationIsACompletedCall() {
    Account acct = newAccount();
    insert completedTask(acct.Id, 'Call', 'Intro call');

    AccountSummaryController.AccountSummary summary = AccountSummaryController.getSummary(
      acct.Id
    );

    Assert.isNotNull(summary.lastCommunication);
    Assert.areEqual('Call', summary.lastCommunication.activityType);
    Assert.areEqual('Intro call', summary.lastCommunication.subject);
    Assert.isNotNull(summary.lastCommunication.occurredAt);
  }

  @IsTest
  static void lastCommunicationIgnoresCompletedToDos() {
    Account acct = newAccount();
    insert completedTask(acct.Id, 'Task', 'Internal to-do');
    insert pastEvent(acct.Id, 'Kickoff meeting');

    AccountSummaryController.AccountSummary summary = AccountSummaryController.getSummary(
      acct.Id
    );

    Assert.areEqual('Meeting', summary.lastCommunication.activityType);
    Assert.areEqual('Kickoff meeting', summary.lastCommunication.subject);
  }

  @IsTest
  static void lastCommunicationPicksTheLaterOfTaskAndEvent() {
    Account acct = newAccount();
    // The task completes now; the meeting ended two days ago, so the task wins.
    insert pastEvent(acct.Id, 'Old meeting');
    insert completedTask(acct.Id, 'Email', 'Recent email');

    AccountSummaryController.AccountSummary summary = AccountSummaryController.getSummary(
      acct.Id
    );

    Assert.areEqual('Email', summary.lastCommunication.activityType);
    Assert.areEqual('Recent email', summary.lastCommunication.subject);
  }

  @IsTest
  static void nextActivityPicksTheEarlierOfOpenTaskAndUpcomingEvent() {
    Account acct = newAccount();
    insert new Task(
      WhatId = acct.Id,
      Subject = 'Send proposal',
      ActivityDate = System.today().addDays(5)
    );
    insert new Event(
      WhatId = acct.Id,
      Subject = 'Demo',
      StartDateTime = System.now().addDays(1),
      EndDateTime = System.now().addDays(1).addHours(1)
    );

    AccountSummaryController.AccountSummary summary = AccountSummaryController.getSummary(
      acct.Id
    );

    Assert.areEqual('Meeting', summary.nextActivity.activityType);
    Assert.areEqual('Demo', summary.nextActivity.subject);
    Assert.isFalse(summary.nextActivity.dateOnly);
  }

  @IsTest
  static void nextActivityFallsBackToAnOpenTaskDueDate() {
    Account acct = newAccount();
    insert new Task(
      WhatId = acct.Id,
      Subject = 'Send proposal',
      ActivityDate = System.today().addDays(5)
    );

    AccountSummaryController.AccountSummary summary = AccountSummaryController.getSummary(
      acct.Id
    );

    Assert.areEqual('Task', summary.nextActivity.activityType);
    Assert.isTrue(summary.nextActivity.dateOnly);
  }

  @IsTest
  static void nullAccountIdIsRejected() {
    try {
      AccountSummaryController.getSummary(null);
      Assert.fail('Expected an AuraHandledException');
    } catch (AuraHandledException ex) {
      Assert.isTrue(ex.getMessage().contains('Account Id is required'));
    }
  }

  @IsTest
  static void userWithoutObjectAccessGetsAReadableError() {
    List<Profile> profiles = [
      SELECT Id
      FROM Profile
      WHERE Name = 'Minimum Access - Salesforce'
      LIMIT 1
    ];
    if (profiles.isEmpty()) {
      return; // The profile is not available in this org; nothing to assert against.
    }
    Account acct = newAccount();
    User restricted;
    System.runAs(new User(Id = UserInfo.getUserId())) {
      restricted = new User(
        Alias = 'noacc',
        Email = 'noaccess.summary@example.com',
        EmailEncodingKey = 'UTF-8',
        LastName = 'NoAccess',
        LanguageLocaleKey = 'en_US',
        LocaleSidKey = 'en_US',
        ProfileId = profiles[0].Id,
        TimeZoneSidKey = 'America/Los_Angeles',
        Username = 'noaccess.summary.' +
          System.currentTimeMillis() +
          '@example.com'
      );
      insert restricted;
    }

    System.runAs(restricted) {
      try {
        AccountSummaryController.getSummary(acct.Id);
        Assert.fail('Expected an AuraHandledException');
      } catch (AuraHandledException ex) {
        Assert.isNotNull(ex.getMessage());
      }
    }
  }
}
