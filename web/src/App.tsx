import { Link, Redirect, Route, Switch, useRoute } from "wouter";
import { AuthProvider, useAuth } from "./components/Auth.tsx";
import { ToastProvider } from "./components/Toast.tsx";
import { TopBar } from "./components/TopBar.tsx";
import { Login } from "./pages/Login.tsx";
import { Register } from "./pages/Register.tsx";
import { Lists } from "./pages/Lists.tsx";
import { ListView } from "./pages/ListView.tsx";
import { Settings } from "./pages/Settings.tsx";
import { Account } from "./pages/Account.tsx";

function Routes() {
  const { user, loading } = useAuth();
  const [isLogin] = useRoute("/login");
  const [isRegister] = useRoute("/register");
  const publicPage = isLogin || isRegister;

  if (loading) return <p className="page-note center">Loading…</p>;
  if (!user && !publicPage) return <Redirect to="/login" replace />;
  if (user && publicPage) return <Redirect to="/" replace />;

  return (
    <Switch>
      <Route path="/login" component={Login} />
      <Route path="/register" component={Register} />
      <Route path="/" component={Lists} />
      <Route path="/lists/:id">{(p) => <ListView id={Number(p.id)} />}</Route>
      <Route path="/lists/:id/settings">{(p) => <Settings id={Number(p.id)} />}</Route>
      <Route path="/account" component={Account} />
      <Route>
        <div className="card auth-card">
          <h1>Not found</h1>
          <p>
            <Link href="/">Back to my lists</Link>
          </p>
        </div>
      </Route>
    </Switch>
  );
}

export function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <TopBar />
        <main className="container">
          <Routes />
        </main>
      </ToastProvider>
    </AuthProvider>
  );
}
