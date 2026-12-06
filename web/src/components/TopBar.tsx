import { Link } from "wouter";
import { useAuth } from "./Auth.tsx";
import { isChristmasDay } from "../snow.ts";

const christmas = isChristmasDay();

export function TopBar() {
  const { user, signOut } = useAuth();
  return (
    <header className="topbar">
      <div className="topbar-in">
        <div className="brand-wrap">
          <Link href="/" className="brand">
            Christmas Tracker
          </Link>
          {christmas && <span className="merry">Merry Christmas!</span>}
        </div>
        {user && (
          <nav className="topnav">
            <Link href="/account" className="navlink">
              {user.display_name}
            </Link>
            <button type="button" className="navlink" onClick={() => void signOut()}>
              Sign out
            </button>
          </nav>
        )}
      </div>
    </header>
  );
}
