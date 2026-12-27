---
"@confect/compiler": patch
"@confect/bundle": patch
"@confect/cli": patch
"@confect/deploy": patch
---

Stop generation and direct deployment when discovery encounters a symbolic link or an unrecognized entry in the Confect source tree instead of silently dropping sources such as `confect/auth.ts`. Keep files such as `auth.config.test.ts` and `auth.config.d.ts` out of deployment entries in both the app and its components.
