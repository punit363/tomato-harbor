import Link from "next/link";
import { DemoReplay } from "../components/demo/replay";
import { StartGuestDemo } from "../components/demo/start";
import styles from "../components/demo/demo.module.css";

const Home = () => (
  <div className={styles.demo}>
    <header className={styles.header}>
      <span className={styles.brand}>Tomato Harbor</span>
      <Link href="/admin">Operator sign-in</Link>
    </header>
    <main className={styles.layout}>
      <section className={styles.intro}>
        <h1>One gateway for OpenAI and Gemini.</h1>
        <p>
          See how Tomato routes around a provider outage, settles token costs,
          and uses a tool to check a customer’s refund eligibility.
        </p>
        <StartGuestDemo />
        <div className={styles.links}>
          <a href="https://github.com/punit363/tomato-harbor">
            Source and API setup
          </a>
          <Link href="/refund">Live refund desk</Link>
        </div>
      </section>
      <DemoReplay />
    </main>
    <footer className={styles.footer}>
      This replay uses sample data and makes no model calls.
    </footer>
  </div>
);

export default Home;
