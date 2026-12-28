import { PageHeader } from "@/components/page-header";
import { createSupply } from "../actions";
import { SupplyForm } from "../supply-form";
import { requireAppOn } from "@/lib/app-guard";
import { BackLink } from "@/components/back-link";

export default async function NewSupplyPage() {
  await requireAppOn("cars");
  return (
    <div className="max-w-2xl p-4 sm:p-6">
      <BackLink href="/vehicles/supplies">Garage</BackLink>
      <PageHeader title="New garage supply" />
      <div className="mt-6">
        <SupplyForm action={createSupply} submitLabel="Add supply" />
      </div>
    </div>
  );
}
