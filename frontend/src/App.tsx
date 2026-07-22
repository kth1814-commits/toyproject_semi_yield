import { NavLink, Navigate, Route, Routes } from "react-router-dom";
import YieldDashboard from "./pages/YieldDashboard";
import RiskAnalysis from "./pages/RiskAnalysis";
import Reports from "./pages/Reports";
import Chat from "./pages/Chat";
import SystemStatus from "./pages/SystemStatus";

const navItems = [
  { to: "/yield-dashboard", label: "수율 대시보드" },
  { to: "/risk-analysis", label: "위험 분석" },
  { to: "/reports", label: "보고서" },
  { to: "/chat", label: "AI RAG 분석" },
  { to: "/system-status", label: "시스템 상태" },
];

export default function App() {
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">Si</span>
          <div>
            <strong>Yield RAG</strong>
            <small>Wafer Analytics</small>
          </div>
        </div>
        <nav>
          {navItems.map((item) => (
            <NavLink key={item.to} to={item.to} className={({ isActive }) => (isActive ? "active" : undefined)}>
              {item.label}
            </NavLink>
          ))}
        </nav>
      </aside>
      <main className="main-panel">
        <Routes>
          <Route path="/" element={<Navigate to="/yield-dashboard" replace />} />
          <Route path="/yield-dashboard" element={<YieldDashboard />} />
          <Route path="/risk-analysis" element={<RiskAnalysis />} />
          <Route path="/reports" element={<Reports />} />
          <Route path="/chat" element={<Chat />} />
          <Route path="/system-status" element={<SystemStatus />} />
        </Routes>
      </main>
    </div>
  );
}
