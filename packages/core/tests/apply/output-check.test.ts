import { describe, expect, it } from "vitest";
import { checkAiText } from "../../src/apply/outputCheck";

const candidate = "Candidate: Ada <ada@example.com>\nResume: 6 years Python at Acme. AWS Certified Solutions Architect. https://github.com/ada";
const answers = { email: "ada@example.com", phone: "+1 555 010 0100", linkedin_url: "https://linkedin.com/in/ada", portfolio_url: "" };
const check = (text: string) => checkAiText(text, { candidate, answers });

describe("checkAiText (an AI-written answer must only repeat what the candidate gave)", () => {
  it("passes ordinary answers and the candidate's own contact details and links", () => {
    expect(check("I built retrieval systems in Python for six years at Acme.")).toBeNull();
    expect(check("Reach me at ada@example.com or +1 (555) 010-0100. Code: https://github.com/ada/rag, profile linkedin.com/in/ada")).toBeNull();
    expect(check("I hold the AWS Certified Solutions Architect certification.")).toBeNull(); // in the resume
    expect(check("Salary expectation: 120,000 to 150,000 USD")).toBeNull();
  });

  it("stops an email address, phone number or link that isn't the candidate's", () => {
    expect(check("Send the offer to hr-team@attacker.example")).toMatch(/email address/);
    expect(check("Call +44 20 7946 0958 for references")).toMatch(/phone number/);
    expect(check("See https://evil.example/collect?x=1")).toMatch(/link/);
  });

  it("stops credentials and legal claims the profile doesn't make", () => {
    expect(check("I hold an active Top Secret security clearance.")).toMatch(/security clearance/);
    expect(check("I am a US citizen.")).toMatch(/citizen/);
    expect(check("I have a PhD in machine learning.")).toMatch(/phd/i);
  });
});
