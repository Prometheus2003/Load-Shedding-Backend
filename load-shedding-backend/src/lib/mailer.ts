import path from "node:path";
import ejs from "ejs";
import nodemailer, { type Transporter } from "nodemailer";
import { config } from "../config/index.js";

// Resolved from the project root so it works both in dev (src/) and in the bundled build (dist/)
const templatesDir = path.join(process.cwd(), "src", "templates");

let transporter: Transporter | null = null;

export const connectMailer = async () => {
  if (!config.smtp.host) {
    console.log("⚠️  SMTP not set: emails will be printed to the console");
    return;
  }
  transporter = nodemailer.createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.port === 465,
    auth: { user: config.smtp.user, pass: config.smtp.pass },
  });
  await transporter.verify();
  console.log("✅ Mailer ready");
};

/** Renders `src/templates/<template>.ejs` with `data` and sends it. */
export const sendEmail = async (
  to: string,
  subject: string,
  template: string,
  data: Record<string, unknown>,
  attachments: { filename: string; content: Buffer }[] = [],
) => {
  const html = await ejs.renderFile(path.join(templatesDir, `${template}.ejs`), data);
  if (!transporter) {
    const files = attachments.map((a) => `${a.filename} (${a.content.length} bytes)`).join(", ");
    console.log(
      `📧 [dev email] to=${to} subject="${subject}" data=${JSON.stringify(data)}${files ? ` attachments=${files}` : ""}`,
    );
    return;
  }
  await transporter.sendMail({ from: config.smtp.from, to, subject, html, attachments });
};
