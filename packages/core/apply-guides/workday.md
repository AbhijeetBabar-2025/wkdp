---
name: workday
hosts: myworkdayjobs.com, myworkdaysite.com
confirm: application (has been )?submitted|thank you for applying|successfully submitted
---
Workday career sites live on <company>.<wdN>.myworkdayjobs.com. Each company needs its own candidate account.

You must never create an account, type a password or ask for a verification code. If the page asks you to sign in or create an account, call finish_form with status "blocked" and blocked_by "login": the person signs in once in the app's browser and the run is retried.

When already signed in: click "Apply", then "Apply Manually" (never "Autofill with Resume" from a third party, never "Apply with LinkedIn"). The application is a wizard: My Information, My Experience, Application Questions, Voluntary Disclosures, Self Identify, Review. Fill each page, then click "Save and Continue". Call `look` after each page change.

Dropdowns in Workday are buttons that open a list: use `choose` on the button with the option text.

Voluntary Disclosures and Self Identify ask about gender, ethnicity, veteran and disability status: choose the "decline" or "do not wish to answer" option. Tick the terms checkbox on that page if it is required.

On the Review page the final button is "Submit". Don't click it: name it in finish_form.
