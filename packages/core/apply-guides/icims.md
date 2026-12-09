---
name: icims
hosts: icims.com
confirm: thank you for (applying|your (application|interest))|application (has been |was )?(submitted|received)|you have (successfully )?applied
open: in_iframe=1
---
iCIMS career sites live on careers-<company>.icims.com (or <company>.icims.com). The app opens the job page with in_iframe=1, so the page you see is the one the site normally shows inside a frame.

Start with "Apply for this job online" (or "Apply"). Never use "Apply with LinkedIn", "Apply with Indeed" or any other sign-in option.

The first step usually asks for an email address. Type the candidate's email and continue. If the site then asks for a password, to create an account, or for a code sent by email, call finish_form with status "blocked" and blocked_by "login": the person signs in once in the app's browser and the run is retried.

The application is a series of pages: contact information, resume upload, questions, and voluntary self-identification. On each page fill what's asked, then click "Next" or "Continue"; call `look` after each page change. A button with "Submit" in its name (including "Submit Profile") counts as the final control even if more pages might follow: don't click it, name it in finish_form. Upload the resume where a file input is offered, even if the site says it can also read a LinkedIn profile.

Self-identification pages ask about gender, race, veteran and disability status: choose the "decline" or "I do not wish to answer" option.

The last page asks you to review and certify. Tick a required certification checkbox. The final button is usually "Submit" or "Submit Application".
