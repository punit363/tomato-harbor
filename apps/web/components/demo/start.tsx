import { Icon } from "../icon";
import styles from "./demo.module.css";

export const StartGuestDemo = () => (
  <form action="/demo/session" method="post">
    <button className={styles.start} type="submit">
      Start judge demo <Icon name="arrow" />
    </button>
  </form>
);
