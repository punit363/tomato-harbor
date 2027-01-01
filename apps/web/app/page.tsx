import Link from "next/link";
import { Brand } from "../components/brand";
import { Icon } from "../components/icon";
import { DemoReplay } from "../components/demo/replay";
import { StartGuestDemo } from "../components/demo/start";
import styles from "../components/demo/demo.module.css";

const Home = () => (
  <div className={styles.demo}>
    <header className={styles.header}>
      <Brand />
      <Link className={styles.operator} href="/admin">
        <Icon name="lock" /> Operator sign-in
      </Link>
    </header>
    <main className={styles.layout}>
      <section className={styles.intro}>
        <h1>
          One gateway for{" "}
          <em>
            OpenAI <span>&amp;</span> Gemini.
          </em>
        </h1>
        <p>
          Route requests, track costs and protect customer data across both
          providers with one OpenAI-compatible API.
        </p>
        <div className={styles.actions}>
          <StartGuestDemo />
          <Link href="/refund">
            Live refund desk <Icon name="external" />
          </Link>
        </div>
        <small>15-minute demo session. No administrator key required.</small>
      </section>
      <DemoReplay />
    </main>
    <footer className={styles.footer}>
      <a href="https://github.com/punit363/tomato-harbor">
        <Icon name="code" /> Source and API setup <Icon name="external" />
      </a>
      <span>Replays use sample data and make no model calls.</span>
    </footer>
  </div>
);

export default Home;
