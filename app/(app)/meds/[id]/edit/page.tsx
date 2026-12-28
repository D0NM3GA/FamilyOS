import { notFound } from "next/navigation";
import { requireActiveProfile } from "@/lib/active-profile";
import { isAdmin, isAdult } from "@/lib/authz";
import { getHouseholdMembers, listPeople } from "@/lib/people";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/page-header";
import { getMedContactsUsed } from "@/lib/meds/contacts-used";
import { updateTaskDefinition } from "../../actions";
import { TaskDefinitionForm } from "../../task-definition-form";
import { requireAppOn } from "@/lib/app-guard";
import { visibleMeds } from "@/lib/tasks/med-visibility";
import { toISODate } from "@/lib/format";
import { BackLink } from "@/components/back-link";

export default async function EditMedPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAppOn("meds");
  const profile = await requireActiveProfile();

  if (!isAdult(profile)) {
    return (
      <div className="max-w-2xl p-4 sm:p-6">
        <BackLink href="/meds">Meds</BackLink>
        <p className="text-sm text-muted-foreground">Only adults can edit medications.</p>
      </div>
    );
  }

  const { id } = await params;

  const [definition, householdMembers, contactPeople, used] = await Promise.all([
    prisma.taskDefinition.findFirst({
      where: { id, householdId: profile.householdId, domain: "MED", ...visibleMeds(profile) },
      include: { assignees: { omit: { photo: true } }, medication: true },
    }),
    getHouseholdMembers(profile.householdId),
    listPeople(profile.householdId, { filter: "contact" }),
    getMedContactsUsed(profile.householdId, profile),
  ]);
  if (!definition) notFound();

  const members = householdMembers.map((p) => ({
    id: p.id,
    firstName: p.firstName,
    lastName: p.lastName,
    grownUp: isAdult(p),
  }));
  const contacts = contactPeople.map(({ id, firstName, lastName }) => ({ id, firstName, lastName }));

  return (
    <div className="max-w-2xl p-4 sm:p-6">
      <BackLink href="/meds/manage">Manage medications</BackLink>
      {/* Wraps rather than truncates: the name is the point of the heading, and one long
          drug name would otherwise push the page sideways on a phone. */}
      <PageHeader title={<span className="block break-words">Edit {definition.title}</span>} />
      <div className="mt-6">
        <TaskDefinitionForm
          action={updateTaskDefinition.bind(null, definition.id)}
          startDate={toISODate(definition.startDate)}
          members={members}
          viewer={{ id: profile.id, admin: isAdmin(profile) }}
          contacts={contacts}
          usedPrescriberIds={used.prescriberIds}
          usedPharmacyIds={used.pharmacyIds}
          submitLabel="Save changes"
          cancelHref="/meds/manage"
          defaults={{
            title: definition.title,
            notes: definition.notes,
            frequencyType: definition.frequencyType,
            interval: definition.interval,
            daysOfWeek: definition.daysOfWeek,
            endDate: definition.endDate && toISODate(definition.endDate),
            points: definition.points,
            timesOfDay: definition.timesOfDay,
            assigneeIds: definition.assignees.map((a) => a.id),
            quantityOnHand: definition.medication?.quantityOnHand ?? null,
            doseAmount: definition.medication?.doseAmount ?? null,
            refillThresholdQuantity: definition.medication?.refillThresholdQuantity ?? null,
            minGapHours: definition.medication?.minGapHours ?? null,
            maxPerDay: definition.medication?.maxPerDay ?? null,
            prescriberId: definition.medication?.prescriberId ?? null,
            pharmacyId: definition.medication?.pharmacyId ?? null,
            private: definition.medication?.private ?? false,
          }}
        />
      </div>
    </div>
  );
}
