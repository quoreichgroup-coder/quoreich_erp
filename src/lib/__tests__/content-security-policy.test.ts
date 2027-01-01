import { expect, it } from "vitest";
import { contentSecurityPolicy } from "../content-security-policy";

const rule = (policy: string, name: string) => policy.split("; ").find(r => r.startsWith(`${name} `));

it("runs only the application's own scripts and talks only to its server", () => {
  const policy = contentSecurityPolicy(["https://api.exemple.test/base/"]);
  expect(rule(policy, "script-src")).toBe("script-src 'self'");
  expect(rule(policy, "object-src")).toBe("object-src 'none'");
  expect(rule(policy, "connect-src")).toBe("connect-src 'self' blob: https://api.exemple.test wss://api.exemple.test");
  expect(contentSecurityPolicy(["http://10.0.0.5:8090"])).toContain("ws://10.0.0.5:8090");
});
it("stays closed when the build names no server", () => {
  expect(rule(contentSecurityPolicy([undefined, ""]), "connect-src")).toBe("connect-src 'self' blob:");
});
