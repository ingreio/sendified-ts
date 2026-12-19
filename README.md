# Sendified for TypeScript and JavaScript

Requires Node.js 18 or later. The SDK has zero runtime dependencies.

```sh
npm install @ingreio/sendified
```

```ts
import { Sendified, SendifiedError, verifyWebhook } from "@ingreio/sendified";

const client = new Sendified(process.env.SENDIFIED_API_KEY!);
```

Use `Sendified` to send emails and push notifications and look up messages. API errors are reported as `SendifiedError`. Pass the raw request body, signature header, and signing secret to `verifyWebhook`.

[Sendified documentation](https://www.sendified.com/docs)
