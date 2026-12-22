import { Description, Label, Radio, RadioGroup } from "@heroui/react";
import type { Familiarity } from "shared";
import { LEVELS } from "../../lib/familiarity";

export function FamiliarityField({
  defaultValue = "some",
}: {
  defaultValue?: Familiarity;
}) {
  return (
    <RadioGroup name="familiarity" defaultValue={defaultValue}>
      <Label>How well do you know this topic?</Label>
      <Description>
        Shapes the human routes you ask for. Without them, agents do all the
        work.
      </Description>
      {LEVELS.map(({ value, label, description }) => (
        <Radio key={value} value={value}>
          <Radio.Content>
            <Radio.Control>
              <Radio.Indicator />
            </Radio.Control>
            <Label>{label}</Label>
          </Radio.Content>
          <Description>{description}</Description>
        </Radio>
      ))}
    </RadioGroup>
  );
}
