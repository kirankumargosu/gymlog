import { useId, useState } from "react";

type Props = {
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
  maxLength?: number;
  required?: boolean;
};

export default function AutocompleteInput({
  label, value, options, onChange, maxLength, required = false,
}: Props) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const query = value.trim().toLocaleLowerCase();
  const matches = query
    ? options.filter((option) => option.toLocaleLowerCase().includes(query)).slice(0, 8)
    : [];

  return (
    <div className="autocomplete-field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        maxLength={maxLength}
        required={required}
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={open && matches.length > 0}
        aria-controls={`${id}-options`}
      />
      {open && matches.length > 0 && (
        <div className="autocomplete-options" id={`${id}-options`} role="listbox">
          {matches.map((option) => (
            <button
              type="button"
              role="option"
              aria-selected={option === value}
              className="autocomplete-option"
              key={option}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onChange(option);
                setOpen(false);
              }}
            >
              {option}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
