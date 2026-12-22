import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Page } from "../Page";
import { StatusTab } from "./StatusTab";
import { UsersTab } from "./UsersTab";

/**
 * The admin panel (use case 13), admins only: reached from the account menu, or More on a phone.
 *
 * @returns The page.
 */
export function AdminPage() {
  return (
    <Page title="Admin" eyebrow="Admins only">
      <Tabs defaultValue="users">
        <TabsList aria-label="Admin sections">
          <TabsTrigger value="users">Users</TabsTrigger>
          <TabsTrigger value="status">Status</TabsTrigger>
        </TabsList>
        <TabsContent value="users">
          <UsersTab />
        </TabsContent>
        <TabsContent value="status">
          <StatusTab />
        </TabsContent>
      </Tabs>
    </Page>
  );
}
