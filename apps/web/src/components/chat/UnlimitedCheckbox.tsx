import { Checkbox } from "@heroui/react";

export function UnlimitedCheckbox({
  value,
  onChange,
  label = "Unlimited tokens",
}: {
  value: boolean;
  onChange: (value: boolean) => void;
  label?: string;
}) {
  return (
    <Checkbox isSelected={value} onChange={onChange}>
      <Checkbox.Content>
        <Checkbox.Control>
          <Checkbox.Indicator />
        </Checkbox.Control>
        {label}
      </Checkbox.Content>
    </Checkbox>
  );
}
