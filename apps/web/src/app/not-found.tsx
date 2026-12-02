import Link from "next/link";
import { T } from "@/components/t";

export default function NotFound() {
  return (
    <div className="card card-pad mx-auto mt-10 max-w-lg text-center">
      <h1 className="text-lg font-semibold"><T s={"Not found"} /></h1>
      <p className="mt-1 text-sm text-muted"><T s={"That page or record does not exist."} /></p>
      <Link href="/" className="btn btn-primary mt-4"><T s={"Back to overview"} /></Link>
    </div>
  );
}
