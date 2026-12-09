import { NavLink } from "react-router-dom";

export default function HistorySectionNav() {
  return (
    <nav className="history-section-nav" aria-label="History sections">
      <NavLink to="/history" end>History</NavLink>
      <NavLink to="/history/reports">Reports</NavLink>
    </nav>
  );
}
