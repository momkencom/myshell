import { redirect } from "next/navigation";

export default function RemovedMarketplaceRoute(): never {
  redirect("/console");
}
