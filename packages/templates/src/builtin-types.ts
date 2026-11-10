/** Shape of a built-in email template, shared by the generator and the API. */
export interface BuiltInTemplate {
  name: string;
  subject: string;
  html: string;
  text: string;
  variables: string[];
}
