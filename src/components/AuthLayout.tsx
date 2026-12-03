import type { PropsWithChildren } from "react";
import { Link } from "react-router-dom";
import { Brand } from "./Brand";

export function AuthLayout({ children }: PropsWithChildren) {
  return (
    <main className="auth-canvas flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <Link to="/" className="mb-7 flex justify-center text-foreground"><Brand /></Link>
        {children}
      </div>
    </main>
  );
}
