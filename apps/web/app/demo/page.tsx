import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import styles from "../../components/demo/demo.module.css";
import { AdminConsole } from "../../components/admin/console";
import { GuestSessionExpiry } from "../../components/demo/session-expiry";
import { StartGuestDemo } from "../../components/demo/start";
import { guestCookie, guestSessions } from "../../lib/guest-session";
import { judgeAuthorization } from "../../lib/judge-gateway";

export const metadata: Metadata = { title: "Tomato · Judge demo" };

const JudgeDemo = async () => {
  const jar = await cookies();
  const session = guestSessions.read(jar.get(guestCookie)?.value);
  const available = Boolean(judgeAuthorization());

  if (session && available)
    return (
      <>
        <GuestSessionExpiry remainingMs={session.remainingMs} />
        <AdminConsole demo />
      </>
    );

  return (
    <div className={styles.demo}>
      <header className={styles.header}>
        <Link className={styles.brand} href="/">
          Tomato Harbor
        </Link>
      </header>
      <main className={styles.guestLayout}>
        <section className={styles.intro}>
          <h1>Judge demo</h1>
          {available ? (
            <>
              <p>Start a 15-minute guest session to open the demo dashboard.</p>
              <StartGuestDemo />
            </>
          ) : (
            <p>The demo dashboard is unavailable on this deployment.</p>
          )}
        </section>
      </main>
    </div>
  );
};

export default JudgeDemo;
