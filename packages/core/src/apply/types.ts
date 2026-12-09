export type FieldType = "text" | "email" | "tel" | "url" | "number" | "date" | "textarea" | "file" | "select" | "multiselect" | "radio" | "checkbox" | "checkboxes" | "combobox";

export type FormField = {
  key: string;
  label: string;
  type: FieldType;
  required: boolean;
  options: string[];
  selector: string;
  /** Required field with no id/name: we can't address it, so planFill routes it to needs_you (M2). */
  untargetable?: boolean;
};

export type FormSchema = { fields: FormField[]; submitSelector: string };

export type FillValue = {
  key: string;
  label: string;
  value: string | string[];
  source: "profile" | "bank" | "ai_map" | "ai_text" | "resume" | "cover_letter";
};

export type FillPlan = { values: FillValue[]; unknown: { key: string; label: string; reason: string }[] };
