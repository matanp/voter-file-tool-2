# Voter File Tool

Tracks a county party's committee membership against the voter file: who holds which seat, how they got it, and who is allowed to see and change that.

This glossary covers the whole repo — `apps/frontend`, `apps/report-server`, and `packages/*`. It is a glossary and nothing else: no specs, no implementation notes.

## Language

### Access

**Privilege**:
The level of authority a person holds in the tool — one of Developer, Admin, Leader, RequestAccess, or ReadAccess.
_Avoid_: permission, role, access level

**Privilege Grant**:
The authoritative record that a person, identified by email, holds a given privilege. A person's privilege is derived from their grant. Without one they can sign in only to redeem a valid invite.
_Avoid_: privileged user

**Acting Privilege**:
The privilege a Developer is simulating in the interface. It changes what is shown, never what is allowed.
_Avoid_: acting permissions, simulated role

**Leader**:
A user whose authority is limited to their assigned jurisdictions for a committee term. A Leader with no assignments for a term can see nothing in it.
_Avoid_: chair, district leader

**Invite**:
A time-limited offer of a privilege to an email address, redeemable once. Redeeming it establishes the person's privilege grant.

### Geography and scope

**Jurisdiction**:
A city or town, optionally narrowed to a single legislative district within it. A jurisdiction with no legislative district covers the whole city or town.
_Avoid_: area, territory, region, locality

**Town**:
The town, or the City of Rochester, that a voter lives in, per the BOE. It is not the same as the city in their mailing address.
_Avoid_: municipality, town code (for the place itself)

**Postal City**:
The city named in a voter's mailing address. It says nothing about where they live for voting purposes and can name a different Town, e.g. many Penfield voters have a Webster mailing address.
_Avoid_: city, town

**Village / Ward**:
The village, Rochester quadrant, or town ward within a Town that a voter lives in, per the BOE. Most voters are in none.
_Avoid_: CC WD Village, village code

**Assignment**:
Authority given to a Leader over one jurisdiction for one committee term. Assignments do not carry across terms.
_Avoid_: jurisdiction (for the grant itself), scope, mapping

**Pending Assignment**:
An assignment recorded on an invite, taking effect when the invite is redeemed.

**Assembly District**:
The state assembly district a voter lives in, or that a committee's election district lies in. It is the only geography that decides Committee Residency.

**Committee Residency**:
Whether a voter lives in the right place to serve on a committee: they must live in the committee's Assembly District. Their town, legislative district and election district don't matter.
_Avoid_: Serve ED = Home ED, district match

**Home ED**:
The election district a voter lives in, per the BOE. It may differ from their Serve ED.

**Serve ED**:
The election district of the committee a member serves on. It may differ from their Home ED.

**Report Scope**:
Whether a report covers a single jurisdiction or the whole county. The two scopes are named `jurisdiction` and `countywide`; here `jurisdiction` names the scope, not the place.

### Time

**Committee Term**:
The fixed period a committee serves, e.g. "2024–2026". Exactly one term is active at a time, and assignments, seats, and memberships all belong to one.
_Avoid_: cycle, session, period

**Calendar Date**:
A day on the calendar, with no time of day and no timezone. A Committee Term's start, an Election Date, a date of birth, a petition's primary date. Two people in different places agree on it without converting anything.
_Avoid_: date (unqualified), day, timestamp

**Instant**:
A specific moment, the same moment everywhere. When a record was created, when an audit entry was written, when a submission arrived. Distinct from a Calendar Date: an Instant answers "when did this happen", a Calendar Date answers "which day is this".
_Avoid_: timestamp, datetime, date (unqualified)

**App Time Zone**:
The zone an Instant's day and time are shown in: the county party's, not the viewer's. Everyone sees a submission on the same day wherever they are, and the server prints the same day the browser does.
_Avoid_: local time, user time zone, server time

**Election Date**:
The Calendar Date an election is held on. Held as a Reference List, chosen when generating a
petition, and printed onto the petition itself. An Admin marks each one that is a primary; a petition
may name only a primary on or after today, in the App Time Zone.
_Avoid_: poll date

### Reference data

**Reference List**:
A standalone list of values an Admin curates, offered as choices elsewhere in the tool.
A Reference List is referenced **by value at the moment of use**: choosing an entry copies its
value into the work at hand rather than pointing back at it. Renaming or removing an entry
therefore changes only what future choices offer — it cannot orphan an existing record, and it
cannot alter anything already produced.
_Avoid_: lookup table, enum, config list

**Office Name**:
The title of a public office a candidate runs for, e.g. "Council Member, District 3". Held as a
Reference List and chosen per candidate when generating a petition. Distinct from a Seat, which
is a position on the committee that a member holds.
_Avoid_: office, position, title, seat

**Value Alias**:
An Admin's statement that one spelling in the voter file means the same as another, so a search for either finds voters under both. The voter records keep their original spelling. The Admin page calls these city spellings.
_Avoid_: merge, correction, synonym

### Committee records

**Committee History**:
The record of how a committee's membership changed during a Committee Term: who was submitted, accepted, rejected, added, resigned, or removed, when, and by whom. It holds only what was actually recorded at the time; anything not recorded is left out, never reconstructed.
_Avoid_: audit log (for this view), activity feed, changelog

**Petition Result**:
Who petitioned for one committee, their votes, and who won. There is one per committee, covering all its seats: the top vote-getters win, one for each seat, and with no more candidates than seats everyone is unopposed. An Admin can fix its votes or date while the winners stay the same, or reopen it, with a reason, to enter it again.
_Avoid_: seat outcome, primary results (for one committee)

**Election Outcome**:
One candidate's part of a Petition Result: won, unopposed, lost, or tied. Visible to Admins only.
_Avoid_: petition outcome context

**Petitioned Seat**:
A seat won by petition, or left vacant because candidates tied for it. It stays petitioned for the whole term, so whoever is appointed to it carries the same weight as an elected member.
_Avoid_: elected seat, weighted seat

**LTED Weight**:
The voting weight of one seat in a committee's election district, set by an Admin or imported from the county's weighted table (`Weighted Vote`). Every seat in the district has this weight; it is not divided among them. Multiplied by the petitioned seats, it gives the committee's **Base Weight**.
_Avoid_: committee weight, ED weight

**Base Weight**:
A committee's LTED Weight times its petitioned seats, whether those seats are filled or not. It matches the weighted table's `Base Weight` column and appears on the Weight Report. The filled share of it is the Designation Weight.
_Avoid_: total weight, ED weight, full weight

**Designation Weight**:
The part of a committee's weight that counts toward designation: the LTED Weight of each petitioned seat that is currently filled. It is incomplete, and not shown as a number, while any petitioned seat has no weight. The Weight Report instead prints the total of the weights it has and marks it incomplete. Its LT/Town table calls this Current Weight, as the county's own report did.
_Avoid_: total weight, vote weight

**Submission**:
A candidate a Leader proposes for a committee, waiting for an Admin to accept or reject it. The candidate is not a member until accepted. A replacement is a Submission paired with an Exit Report on the member being replaced.
_Avoid_: request, committee change request

**Exit Report**:
A Leader's report that a member resigned or should be removed, waiting for an Admin to confirm or reject it. The member stays ACTIVE and seated until confirmed.
_Avoid_: removal request, pending removal, resignation request

**Resignation Letter**:
The file a member's resignation came in, attached to a resignation Exit Report or to an Admin's recorded resignation. Kept indefinitely once the resignation is recorded.
_Avoid_: resignation document, attachment, upload

**Hard Stop**:
An eligibility rule a candidate fails that blocks adding or submitting them, such as a party or district mismatch or a full committee (unless the candidate replaces a member). A warning is the nonblocking counterpart.
_Avoid_: error, validation failure

**Eligibility Override**:
An Admin adding a candidate despite hard stops, with a recorded reason. Some hard stops cannot be overridden.
_Avoid_: force add

### Reports and email

**Report**:
A file a person asks the tool to make, such as a sign-in sheet, a petition or a voter list. It's made in the background, and the person downloads it once it's ready. Work the tool runs on its own schedule, such as checking members against the BOE file, is not a Report, and neither is a voter import.
_Avoid_: job, export

**Sent**:
An email the mail provider accepted. It says nothing about whether the email reached the recipient: a Sent email can still bounce.
_Avoid_: delivered

**Delivered**:
An email the recipient's mail server accepted. Only the provider's later notice can show it, so an email is Sent first and Delivered, if ever, after.
_Avoid_: sent, received
