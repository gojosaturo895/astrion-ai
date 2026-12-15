import { NextRequest, NextResponse } from "next/server";
import { isTrustedRequestOrigin } from "@/lib/security";

const BLOCKED_PROBE_PATHS = [
  "/.env",
  "/.git",
  "/.svn",
  "/.hg",
  "/.htaccess",
  "/.htpasswd",
  "/.ds_store",
  "/wp-admin",
  "/wp-login.php",
  "/wp-content",
  "/wp-includes",
  "/xmlrpc.php",
  "/phpmyadmin",
  "/pma",
  "/cgi-bin",
  "/actuator",
  "/server-status",
  "/vendor/phpunit",
  "/boaform",
  "/etc/passwd",
];

const SUSPICIOUS_QUERY_PATTERN =
  /(?:\.\.%2f|%2e%2e|%00|<script\b|javascript:|vbscript:|\bunion\b[\s+]+all[\s+]+select\b|\bunion\b[\s+]+select\b)/i;

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const lowerPath = pathname.toLowerCase();

  // Block path traversal and null bytes immediately
  if (
    lowerPath.includes("..") ||
    lowerPath.includes("%2e%2e") ||
    lowerPath.includes("%00") ||
    lowerPath.includes("\\")
  ) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  // Block automated scanner & exploit probe paths
  if (
    BLOCKED_PROBE_PATHS.some(
      (probe) => lowerPath === probe || lowerPath.startsWith(`${probe}/`)
    ) ||
    lowerPath.endsWith(".php") ||
    lowerPath.endsWith(".asp") ||
    lowerPath.endsWith(".aspx")
  ) {
    return new NextResponse("Not Found", { status: 404 });
  }

  // Block obvious XSS / SQLi / traversal probes in query strings
  if (search && SUSPICIOUS_QUERY_PATTERN.test(decodeURIComponentSafe(search))) {
    return new NextResponse("Blocked by security policy", { status: 403 });
  }

  // Cross-site request forgery & Content-Type enforcement on API mutations
  if (pathname.startsWith("/api/")) {
    const method = request.method.toUpperCase();
    if (method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE") {
      if (!isTrustedRequestOrigin(request)) {
        return NextResponse.json(
          { error: "Untrusted request origin." },
          { status: 403 }
        );
      }

      if (method === "POST" || method === "PUT" || method === "PATCH") {
        const ct = (request.headers.get("content-type") || "").toLowerCase();
        if (!ct.includes("application/json")) {
          return NextResponse.json(
            { error: "Content-Type must be application/json." },
            { status: 415 }
          );
        }
      }
    }
  }

  const response = NextResponse.next();

  if (pathname.startsWith("/api/") || pathname.startsWith("/admin")) {
    response.headers.set(
      "Cache-Control",
      "no-store, no-cache, must-revalidate, private"
    );
    response.headers.set("Pragma", "no-cache");
  }

  return response;
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|gif|webp|ico|css|js|map|woff2?)$).*)",
  ],
};
