import { Link } from "react-router";
import { Card } from "@/components/ui/card";
import { Page } from "./Page";

/**
 * The page for an address that leads nowhere, or that the user may not open.
 *
 * @returns The page.
 */
export function NotFoundPage() {
  return (
    <Page title="Page not found">
      <Card className="gap-2 p-6 text-muted-foreground">
        <p className="m-0">There's nothing at this address</p>
        <p className="m-0">
          <Link to="/">Go to Today</Link>
        </p>
      </Card>
    </Page>
  );
}
