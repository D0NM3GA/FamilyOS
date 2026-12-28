import { PageHeader } from "@/components/page-header";
import { createVehicle, lookUpVin } from "../actions";
import { VehicleForm } from "../vehicle-form";
import { requireAppOn } from "@/lib/app-guard";
import { BackLink } from "@/components/back-link";

export default async function NewVehiclePage() {
  await requireAppOn("cars");

  return (
    <div className="max-w-2xl p-4 sm:p-6">
      <BackLink href="/vehicles">Cars</BackLink>
      <PageHeader title="New vehicle" />
      <div className="mt-6">
        <VehicleForm action={createVehicle} submitLabel="Add vehicle" cancelHref="/vehicles" lookUpVin={lookUpVin} />
      </div>
    </div>
  );
}
