import type { Metadata } from "next";
import { RefundDesk } from "../../components/refund/refund-desk";

export const metadata: Metadata = {
  title: "Refund support · Tomato",
  description: "Resolve a simulated refund against Tomato demo orders.",
};

const RefundPage = () => <RefundDesk />;

export default RefundPage;
