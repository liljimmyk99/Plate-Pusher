import type { Exercise, Variation } from "@/api";

/**
 * A variation's variant cards. The variants list, targets and the In
 * supersets group arrive with the exercise page's variants (#19).
 */
export function VariationVariants({ variation }: { exercise: Exercise; variation: Variation; showArchived: boolean }) {
  return <p className="m-0 text-sm text-muted-foreground">{`No ${variation.name} variants yet.`}</p>;
}

VariationVariants.Supersets = function Supersets(props: { exercise: Exercise; showArchived: boolean }) {
  void props;
  return null;
};
