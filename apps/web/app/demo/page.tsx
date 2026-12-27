import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import styles from "../../components/demo/demo.module.css";
import { DemoReplay } from "../../components/demo/replay";
import { GuestSessionExpiry } from "../../components/demo/session-expiry";
import { StartGuestDemo } from "../../components/demo/start";
import { guestCookie, guestSessions } from "../../lib/guest-session";

export const metadata: Metadata = { title: "Tomato · Judge demo" };

const JudgeDemo = async () => {
  const jar = await cookies();
  const session = guestSessions.read(jar.get(guestCookie)?.value);

  return (
    <div className={styles.demo}>
      <header className={styles.header}>
        <Link className={styles.brand} href="/">
          Tomato Harbor
        </Link>
        {session && (
          <form action="/demo/session?end=1" method="post">
            <button type="submit">End demo session</button>
          </form>
        )}
      </header>
      {session ? (
        <main className={styles.guestLayout}>
          <GuestSessionExpiry remainingMs={session.remainingMs} />
          <section className={styles.intro}>
            <h1>Judge demo</h1>
            <p>
              You’re signed in as a guest. Explore an example team and a
              recorded request in this read-only session.
            </p>
            <dl className={styles.sampleTeam} aria-label="Sample team settings">
              <div>
                <dt>Sample team</dt>
                <dd>Refund Support</dd>
              </div>
              <div>
                <dt>Example budget</dt>
                <dd>₹40</dd>
              </div>
              <div>
                <dt>Routing policy</dt>
                <dd>OpenAI first, Gemini fallback</dd>
              </div>
              <div>
                <dt>Recorded fallback</dt>
                <dd>HTTP 200 · 2.26 seconds</dd>
              </div>
            </dl>
          </section>
          <DemoReplay />
        </main>
      ) : (
        <main className={styles.guestLayout}>
          <section className={styles.intro}>
            <h1>Judge demo</h1>
            <p>Start a 15-minute guest session to explore the demo.</p>
            <StartGuestDemo />
          </section>
        </main>
      )}
      <footer className={styles.footer}>
        The demo uses sample data and makes no model calls.
      </footer>
    </div>
  );
};

export default JudgeDemo;
