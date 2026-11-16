import type { SignoffRecipient } from "../../shared/signoffs";

const normalize = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

export function filterSignoffRecipients(
  companies: SignoffRecipient[],
  query: string,
) {
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  return companies.flatMap((company) => {
    const options = [
      { id: null, name: "Company email", email: company.email },
      ...company.contacts,
    ].filter((contact) => {
      const text = normalize(
        `${company.name} ${contact.name} ${contact.email ?? ""}`,
      );
      return terms.every((term) => text.includes(term));
    });
    return options.length ? [{ ...company, options }] : [];
  });
}
