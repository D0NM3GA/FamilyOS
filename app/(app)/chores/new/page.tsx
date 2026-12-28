import { requireActiveProfile } from "@/lib/active-profile";
import { isAdult } from "@/lib/authz";
import { getHouseholdMembers } from "@/lib/people";
import { PageHeader } from "@/components/page-header";
import { createTaskDefinition } from "../actions";
import { TaskDefinitionForm } from "../task-definition-form";
import { requireAppOn } from "@/lib/app-guard";
import { toISODate } from "@/lib/format";
import { BackLink } from "@/components/back-link";

export default async function NewChorePage() {
  await requireAppOn("chores");
  const profile = await requireActiveProfile();

  if (!isAdult(profile)) {
    return (
      <div className="max-w-2xl p-4 sm:p-6">
        <BackLink href="/chores">Chores</BackLink>
        <p className="text-sm text-muted-foreground">Only adults can create chores.</p>
      </div>
    );
  }

  const members = (await getHouseholdMembers(profile.householdId)).map(
    ({ id, firstName, lastName }) => ({ id, firstName, lastName }),
  );

  return (
    <div className="max-w-2xl p-4 sm:p-6">
      <BackLink href="/chores">Chores</BackLink>
      <PageHeader title="New chore" />
      <div className="mt-6">
        <TaskDefinitionForm
          action={createTaskDefinition}
          startDate={toISODate(new Date())}
          members={members}
          submitLabel="Add chore"
          cancelHref="/chores"
        />
      </div>
    </div>
  );
}
