import { ShieldCheck } from "lucide-react";
import { Link, NavLink } from "react-router-dom";
import { useAdmin } from "../contexts/AdminContext";
import { Brand } from "./Brand";
import { navigationGroups } from "./navigation";

export function Sidebar({ mobile = false, onNavigate }: { mobile?: boolean; onNavigate?: () => void }) {
  const { isAdmin } = useAdmin();
  return (
    <aside className={`${mobile ? "flex" : "sticky top-0 hidden lg:flex"} h-dvh w-full flex-col bg-[#142421] px-4 py-5 text-white lg:w-[15rem] lg:shrink-0`}>
      <Link to="/app" onClick={onNavigate} className="mb-7 flex items-center gap-3 px-2 text-lg font-bold">
        <Brand />
      </Link>
      <nav aria-label="Navegação principal" className="scrollbar-none min-h-0 flex-1 space-y-4 overflow-y-auto">
        {navigationGroups.map((group) => (
          <div key={group.label}>
            <p className="mb-1 px-3 text-[10px] font-semibold uppercase tracking-wider text-[#9dafaa]">{group.label}</p>
            <div className="space-y-0.5">
              {group.items.map(({ icon: Icon, label, to }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={to === "/app"}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    `group flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors ${
                      isActive
                        ? "bg-accent text-[#15251e]"
                        : "text-[#d1dfd9] hover:bg-white/10 hover:text-white"
                    }`
                  }
                >
                  <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                  {label}
                </NavLink>
              ))}
            </div>
          </div>
        ))}
      </nav>
      {isAdmin ? <NavLink to="/admin" onClick={onNavigate} className="mt-3 flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium text-white/80 hover:bg-white/10"><ShieldCheck className="h-[18px] w-[18px]" />Administracao</NavLink> : null}
    </aside>
  );
}
