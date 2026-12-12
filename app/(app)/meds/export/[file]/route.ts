import { serveCsvExport } from "@/lib/export";
import { MED_EXPORTS } from "@/lib/meds/export";

// /meds/export/<name>.csv — see lib/export.ts for auth (adults only) and headers. Every file
// here is sensitive: a POST from /data (a GET is sent back there to ask for one).
export function GET(request: Request, { params }: { params: Promise<{ file: string }> }) {
  return serveCsvExport(request, params, "meds", MED_EXPORTS);
}

export function POST(request: Request, { params }: { params: Promise<{ file: string }> }) {
  return serveCsvExport(request, params, "meds", MED_EXPORTS);
}
