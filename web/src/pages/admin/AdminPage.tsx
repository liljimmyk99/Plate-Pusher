import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Page } from "../Page";
import { UsersTab } from "./UsersTab";

/** The admin panel (use case 13), admins only: reached from the profile menu. */
export function AdminPage() {
  return (
    <Page title="Admin" eyebrow="Admins only">
      <Tabs defaultValue="users">
        <TabsList aria-label="Admin sections">
          <TabsTrigger value="users">Users</TabsTrigger>
        </TabsList>
        <TabsContent value="users">
          <UsersTab />
        </TabsContent>
      </Tabs>
    </Page>
  );
}
