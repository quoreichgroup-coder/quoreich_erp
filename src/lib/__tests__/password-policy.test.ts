import { expect, it } from "vitest";
import cases from "../../../services/api/src/test/resources/password-policy-cases.json";
import { passwordRefusal } from "../password-policy";

// Mêmes cas que PasswordPolicyTest.java : l'écran et le serveur sur site doivent répondre pareil.
it.each(cases)("$password → $result", ({ password, email, result }) => {
  expect(passwordRefusal(password, email)).toBe(result);
});
