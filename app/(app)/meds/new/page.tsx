import { requireActiveProfile } from "@/lib/active-profile";
import { isAdmin, isAdult } from "@/lib/authz";
import { getHouseholdMembers, listPeople } from "@/lib/people";
import { PageHeader } from "@/components/page-header";
import { getMedContactsUsed } from "@/lib/meds/contacts-used";
import { createTaskDefinition } from "../actions";
import { TaskDefinitionForm } from "../task-definition-form";
import { requireAppOn } from "@/lib/app-guard";
import { toISODate } from "@/lib/format";
import { BackLink } from "@/components/back-link";

export default async function NewMedPage() {
  await requireAppOn("meds");
  const profile = await requireActiveProfile();

  if (!isAdult(profile)) {
    return (
      <div className="max-w-2xl p-4 sm:p-6">
        <BackLink href="/meds">Meds</BackLink>
        <p className="text-sm text-muted-foreground">Only adults can add medications.</p>
      </div>
    );
  }

  const [members, contacts, used] = await Promise.all([
    getHouseholdMembers(profile.householdId).then((people) =>
      people.map((p) => ({ id: p.id, firstName: p.firstName, lastName: p.lastName, grownUp: isAdult(p) })),
    ),
    // Narrowed before crossing into the "use client" form — listPeople's full rows carry
    // email/phone/notes that a prescriber/pharmacy picker has no reason to serialize down.
    listPeople(profile.householdId, { filter: "contact" }).then((people) =>
      people.map(({ id, firstName, lastName }) => ({ id, firstName, lastName })),
    ),
    getMedContactsUsed(profile.householdId, profile),
  ]);

  return (
    <div className="max-w-2xl p-4 sm:p-6">
      <BackLink href="/meds">Meds</BackLink>
      <PageHeader title="New medication" />
      <div className="mt-6">
        <TaskDefinitionForm
          action={createTaskDefinition}
          startDate={toISODate(new Date())}
          members={members}
          viewer={{ id: profile.id, admin: isAdmin(profile) }}
          contacts={contacts}
          usedPrescriberIds={used.prescriberIds}
          usedPharmacyIds={used.pharmacyIds}
          submitLabel="Add medication"
          cancelHref="/meds"
        />
      </div>
    </div>
  );
}
