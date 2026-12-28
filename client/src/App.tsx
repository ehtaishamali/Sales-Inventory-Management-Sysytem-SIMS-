import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Route, Switch } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import Home from "./pages/Home";
import Login from "./pages/Login";
import AuthAction from "./pages/AuthAction";

// NOTE: About pages
// - When the app has many pages, lazy-load them instead of importing each one above:
//   `const Foo = lazy(() => import("./pages/Foo"))`, and wrap `<Switch>` in `<Suspense>`
// - A page imported above is fetched on every load, and Preview requests each source file
//   separately, so the number of requests grows with the number of pages

function Router() {
  // make sure to consider if you need authentication for certain routes
  return (
    <Switch>
      <Route path={"/login"} component={Login} />
      <Route path={"/forgot-password"} component={() => <AuthAction mode="forgot-password" />} />
      <Route path={"/verify-email"} component={() => <AuthAction mode="verify-email" />} />
      <Route path={"/reset-password"} component={() => <AuthAction mode="reset-password" />} />
      <Route path={"/"} component={Home} />
      <Route path={"/inventory"} component={Home} />
      <Route path={"/sales"} component={Home} />
      <Route path={"/purchases"} component={Home} />
      <Route path={"/contacts"} component={Home} />
      <Route path={"/day-book"} component={Home} />
      <Route path={"/expenses"} component={Home} />
      <Route path={"/accounting"} component={Home} />
      <Route path={"/administration"} component={Home} />
      <Route path={"/404"} component={NotFound} />
      {/* Final fallback route */}
      <Route component={NotFound} />
    </Switch>
  );
}

// NOTE: About Theme
// - First choose a default theme according to your design style (dark or light bg), than change color palette in index.css
//   to keep consistent foreground/background color across components
// - If you want to make theme switchable, pass `switchable` ThemeProvider and use `useTheme` hook

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider
        defaultTheme="light"
        // switchable
      >
        <TooltipProvider>
          <Toaster />
          <Router />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
