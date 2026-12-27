import type { Metadata } from "next";
import { AdminConsole } from "../../components/admin/console";

export const metadata: Metadata = { title: "Tomato · Operator console" };

const Admin = () => <AdminConsole />;

export default Admin;
