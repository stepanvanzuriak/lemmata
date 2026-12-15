import Mathlib
import Lift.Detection

theorem common_set {n k : ℕ} (hk : 4 ≤ k) (c : ℝ) (hc : 0 < c)
    (x : Fin n → ℝ) (hx : Function.Injective x)
    (B : Finset (Finset (Fin n))) (size : ∀ S ∈ B, S.card = k)
    (dense : c * (n : ℝ)^2 ≤ B.card)
    (sarkar : ∀ y : Fin n → ℝ, Function.Injective x →
      (∀ (l : ℝ × ℝ) (S : Finset (Fin n)), (∀ i ∈ S, y i = l.1*x i+l.2) → S.card ≤ k) →
      ∀ L : Finset (ℝ × ℝ), (∀ l ∈ L, ∃ S : Finset (Fin n), 4 ≤ S.card ∧
        ∀ i ∈ S, y i = l.1*x i+l.2) → (L.card : ℝ) < c * (n : ℝ)^2) :
    ∃ T : Finset (Fin n), T.card = k+1 ∧
      ∀ z : Fin n → ℝ, (∀ S ∈ B, ∃ m b : ℝ, ∀ i ∈ S, z i = m*x i+b) →
        ∃ m b : ℝ, ∀ i ∈ T, z i = m*x i+b := by
  classical
  obtain ⟨y,hy,det⟩ := detecting_lift x {U | ∃ S ∈ B, U = (S : Set (Fin n))}
  by_contra bad
  have cap : ∀ (l : ℝ × ℝ) (S : Finset (Fin n)), (∀ i ∈ S, y i = l.1*x i+l.2) → S.card ≤ k := by
    intro l S h
    by_contra! big
    obtain ⟨T,sub,ct⟩ := Finset.exists_subset_card_eq big
    apply bad
    refine ⟨T,ct,?_⟩
    intro z hz
    apply det T ⟨l.1,l.2,fun i hi => h i (sub hi)⟩ z
    rintro _ ⟨U,hu,rfl⟩
    exact hz U hu
  have lines : ∀ S ∈ B, ∃ l : ℝ × ℝ, ∀ i ∈ S, y i = l.1*x i+l.2 := by
    intro S hs
    obtain ⟨m,b,h⟩ := hy S ⟨S,hs,rfl⟩
    exact ⟨(m,b),h⟩
  choose! f hf using lines
  have inj : Set.InjOn f (↑B) := by
    intro S hs T ht e
    have h := cap (f S) (S ∪ T) (by
      intro i hi
      rcases Finset.mem_union.mp hi with h|h
      · exact hf S hs i h
      · rw [e]
        exact hf T ht i h)
    exact (Finset.eq_of_subset_of_card_le Finset.subset_union_left
      (h.trans (size S hs).ge)).trans
      (Finset.eq_of_subset_of_card_le Finset.subset_union_right
      (h.trans (size T ht).ge)).symm
  have small := sarkar y hx cap (B.image f) (by
    intro l hl
    obtain ⟨S,hs,rfl⟩ := Finset.mem_image.mp hl
    exact ⟨S,hk.trans (size S hs).ge,hf S hs⟩)
  rw [Finset.card_image_iff.mpr inj] at small
  exact (not_lt_of_ge dense) small
#print axioms common_set
