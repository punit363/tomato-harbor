import {
  paise,
  readable,
  refundError,
  type Order,
  type RefundSession,
} from "./refund-api";
import styles from "./refund.module.css";

export const RefundOrderList = ({
  orders,
  select,
}: {
  orders: Order[];
  select: (id: string) => void;
}) => (
  <section className={styles.panel} aria-label="Your orders">
    <h2>Your orders</h2>
    {orders.length === 0 && <p>No demo orders are available.</p>}
    <ul className={styles.orders}>
      {orders.map((order) => (
        <li key={order.id}>
          <div className={styles.orderHeading}>
            <strong>{order.id}</strong>
            <span>{paise(order.totalPaise)}</span>
          </div>
          <p>
            {readable(order.status)}
            {order.refund && " · Refund recorded"}
          </p>
          <ul className={styles.items}>
            {order.items.map((item) => (
              <li key={item.lineId}>
                {item.quantity} × {item.title} · {paise(item.unitPricePaise)}{" "}
                each
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => select(order.id)}>
            Use order ID
          </button>
        </li>
      ))}
    </ul>
  </section>
);

export const RefundActivity = ({ session }: { session: RefundSession }) => {
  const result = session.lastConfirmation;

  return (
    <>
      {result && (
        <div className={styles.outcome} role="status">
          {result.ok ? (
            <>
              <strong>
                {result.data.status === "issued"
                  ? "Simulated refund recorded"
                  : "Refund already recorded"}
              </strong>
              <p>
                {paise(result.data.refund.amountPaise)} · Reference{" "}
                <code>{result.data.refund.id}</code>
              </p>
            </>
          ) : (
            <p>{refundError(result.code)}</p>
          )}
        </div>
      )}
      {session.escalation && (
        <div className={styles.outcome} role="status">
          <strong>Simulated escalation recorded</strong>
          <p>
            Ticket <code>{session.escalation.id}</code>
          </p>
        </div>
      )}
      <details className={styles.activity}>
        <summary>Tool activity</summary>
        <p>
          Session <code>{session.sessionId}</code>
        </p>
        {session.tools.length > 0 && (
          <ol>
            {session.tools.map((tool, index) => (
              <li key={index}>
                {readable(tool.name)} · {readable(tool.outcome)}
              </li>
            ))}
          </ol>
        )}
        {session.requestIds.length > 0 && (
          <p>
            Gateway requests{" "}
            {session.requestIds.map((id) => (
              <code key={id}>{id}</code>
            ))}
          </p>
        )}
      </details>
    </>
  );
};
