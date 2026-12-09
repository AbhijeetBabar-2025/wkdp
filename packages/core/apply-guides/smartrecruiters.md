---
name: smartrecruiters
hosts: jobs.smartrecruiters.com, careers.smartrecruiters.com
confirm: thank you for applying|application (has been )?(sent|received|submitted)|thanks for applying
---
SmartRecruiters job pages show the description first. Click "I'm interested" or "Apply now" to open the application.

The application form lives inside a web component; `look` sees inside it. It can span more than one step: fill a step, then click "Next" to reach the next one. Call `look` again after every step change.

A cookie banner may appear: choose the narrowest option.

Resume upload is at the top of the first step. Some forms offer "Apply with LinkedIn" or another account: never use those, always fill the form by hand.

The last step has "Submit" or "Send". Don't click it: name it in finish_form.
