import Mathlib

theorem detecting_lift {I : Type} [Fintype I] (x : I → ℝ) (B : Set (Set I)) :
    let aff := fun (S : Set I) (y : I → ℝ) => ∃ m b : ℝ, ∀ i ∈ S, y i = m*x i+b
    let lift := fun y => ∀ S ∈ B, aff S y
    ∃ y, lift y ∧ ∀ S, aff S y → ∀ z, lift z → aff S z := by
  classical
  intro aff lift
  let F : Set I → Submodule ℝ (I → ℝ) := fun S =>
    { carrier := {y | aff S y}
      zero_mem' := by exact ⟨0,0,by simp⟩
      add_mem' := by
        rintro y z ⟨m,b,h⟩ ⟨n,c,g⟩
        refine ⟨m+n,b+c,?_⟩
        intro i hi
        change y i + z i = _
        rw [h i hi,g i hi]
        ring
      smul_mem' := by
        rintro r y ⟨m,b,h⟩
        refine ⟨r*m,r*b,?_⟩
        intro i hi
        change r * y i = _
        rw [h i hi]
        ring }
  let L : Submodule ℝ (I → ℝ) :=
    { carrier := {y | lift y}
      zero_mem' := fun S _ => (F S).zero_mem
      add_mem' := fun {y z} hy hz S hs => (F S).add_mem (hy S hs) (hz S hs)
      smul_mem' := fun r y hy S hs => (F S).smul_mem r (hy S hs) }
  let P := fun S => (F S).comap L.subtype
  let J := {S : Set I // P S ≠ ⊤}
  have h := Submodule.iUnion_ssubset_of_forall_ne_top_of_card_lt
    (Finset.univ : Finset J) (fun j => P j.val) (fun j => j.property)
    (by simp [ENat.card_eq_top_of_infinite])
  obtain ⟨y,_,hy⟩ := Set.exists_of_ssubset h
  refine ⟨y.val,y.property,?_⟩
  intro S hs z hz
  have ht : P S = ⊤ := by
    by_contra hn
    apply hy
    exact Set.mem_iUnion.mpr ⟨⟨S,hn⟩,Set.mem_iUnion.mpr ⟨Finset.mem_univ _,hs⟩⟩
  change (⟨z,hz⟩ : L) ∈ P S
  rw [ht]
  trivial
#print axioms detecting_lift
