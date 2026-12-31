import { useLayoutEffect } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { Redirect, Route, Switch, useLocation, useSearch } from "wouter";

import { ThemeProvider } from "@/lib/ThemeProvider";
import { AuthProvider, useAuth } from "@/hooks/use-auth";
import { useHousehold } from "@/hooks/use-household";
import { useKeyboardOpen } from "@/hooks/use-keyboard";
import { Fleeting, useStartAtHeading } from "@/lib/focus";
import { LiveProvider } from "@/lib/live";
import { queryClient } from "@/lib/queryClient";
import { isPWA } from "@/lib/pwaUtils";
import { returnTo, signInPath } from "@/lib/return-to";
import { screen } from "@/lib/screen";
import BottomNavigation from "@/components/bottom-navigation";
import { Question } from "@/components/confirm";
import { ErrorBoundary } from "@/components/error-boundary";
import { Notice } from "@/components/error-note";
import { IOSInstallBanner } from "@/components/ios-install-banner";
import { waitingFor } from "@/components/load-state";
import { AddChore } from "@/pages/add-chore";
import { AddEvent } from "@/pages/add-event";
import AddExpense from "@/pages/add-expense";
import AddListing from "@/pages/add-listing";
import AuthPage from "@/pages/auth-page";
import Calendar from "@/pages/calendar";
import Chores from "@/pages/chores";
import Dashboard from "@/pages/dashboard";
import Expenses from "@/pages/expenses";
import ForgotPassword from "@/pages/forgot-password";
import Home from "@/pages/home";
import Landing from "@/pages/landing";
import ListingDetail from "@/pages/listing-detail";
import Messages from "@/pages/messages";
import NotFound from "@/pages/not-found";
import Onboarding from "@/pages/onboarding";
import Profile from "@/pages/profile";
import ResetPassword from "@/pages/reset-password";
import Roommates from "@/pages/roommates";

const accountPages = {
  "/onboarding": Onboarding,
  "/profile": Profile,
  "/settings": Profile,
  "/add-listing": AddListing,
};

// Without a household these show Home, which offers to create or join one.
const householdPages = {
  "/chores": Chores,
  "/expenses": Expenses,
  "/calendar": Calendar,
  "/messages": Messages,
  "/dashboard": Dashboard,
  "/add-expense": AddExpense,
  "/add-chore": AddChore,
  "/add-event": AddEvent,
};

function SignInFirst() {
  const [location] = useLocation();
  const search = useSearch();
  return <Redirect to={signInPath(search ? `${location}?${search}` : location)} replace />;
}

function Pages({ signedIn, hasHousehold }: { signedIn: boolean; hasHousehold: boolean }) {
  return (
    <Switch>
      <Route path="/roommates" component={Roommates} />
      <Route path="/listings/:id" component={ListingDetail} />
      <Route path="/auth">{signedIn ? <Redirect to={returnTo("/")} replace /> : <AuthPage />}</Route>
      <Route path="/forgot-password" component={ForgotPassword} />
      <Route path="/reset-password" component={ResetPassword} />
      <Route path="/">{signedIn ? <Home /> : isPWA() ? <AuthPage /> : <Landing />}</Route>
      {Object.entries(accountPages).map(([path, Page]) => (
        <Route key={path} path={path} component={signedIn ? Page : SignInFirst} />
      ))}
      {Object.entries(householdPages).map(([path, Page]) => (
        <Route key={path} path={path} component={!signedIn ? SignInFirst : hasHousehold ? Page : Home} />
      ))}
      <Route component={NotFound} />
    </Switch>
  );
}

function Shell() {
  const { user, userQuery } = useAuth();
  const householdQuery = useHousehold();
  const [location] = useLocation();
  const isTyping = useKeyboardOpen();

  const hasHousehold = !!user && !!householdQuery.data;
  const waiting = waitingFor("your account", userQuery) ?? (user && waitingFor("your household", householdQuery));
  const home = user && !waiting ? (householdQuery.data?.id ?? null) : undefined;
  // Together with the pages, before anyone can do something on them.
  useLayoutEffect(() => {
    screen.home = home;
  }, [home]);
  // Each page starts afresh for another person or home, so nothing typed or asked in one reaches the other.
  const page = `${user?.id} ${home} ${location}`;
  useStartAtHeading(waiting ? null : page);

  return (
    <div className={`max-w-md mx-auto min-h-screen relative ${isTyping ? "typing" : ""}`} style={{ background: "var(--background)" }}>
      {waiting ? (
        <Fleeting as="main" next={() => []} className="min-h-screen flex flex-col justify-center p-6">
          <h1 className="sr-only">myRoommate</h1>
          {waiting}
        </Fleeting>
      ) : (
        <main>
          <ErrorBoundary key={page}>
            <Pages signedIn={!!user} hasHousehold={hasHousehold} />
            <Question />
          </ErrorBoundary>
        </main>
      )}
      {!waiting && hasHousehold && !isTyping && <BottomNavigation />}
      <IOSInstallBanner />
      <Notice />
    </div>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <LiveProvider>
          <ThemeProvider>
            <Shell />
          </ThemeProvider>
        </LiveProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
