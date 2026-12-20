# SRS §8.1 Seat Weight Clarification

Date: 2026-11-17  
Applies to: `docs/SRS/SRS_v0.1_Committee_Membership_Governance.md` (§8.1 LTED and Seat Weights)

## SRS text

> - Each LTED has a total weight provided by BOE (decimals allowed)
> - Each LTED has four seats
> - Seat weight = LTED total weight ÷ 4

## Clarification

The weight MCDC provides for each LTED is a **per-seat** weight, not an LTED total, and it is not divided by the seat count:

- The weight comes from the MCDC weighted table's `Weighted Vote` column, not from BOE. See [SRS_LTED_WEIGHT_SOURCE.md](SRS_LTED_WEIGHT_SOURCE.md).
- Every seat in the LTED carries that full weight.
- A seat counts toward designation only if it was petitioned on **and** is filled now.
- An LTED's Base Weight is the per-seat weight × its petitioned seats. Its Designation Weight is the per-seat weight × its petitioned seats that are filled.

The weighted table itself confirms this. On every data row of `Base Committee Weight by LTED 20260109.xlsx`, `Base Weight` = `Weighted Vote` × `Weighted Seats`. MCDC confirmed the reading on 2026-11-17.

"Each LTED has four seats" is the MCDC default. The seat count is configurable; see [SRS_ADDITIONAL_REQUIREMENTS_Governance_Config.md](SRS_ADDITIONAL_REQUIREMENTS_Governance_Config.md).

## Definitions

**LTED Weight**, **Base Weight** and **Designation Weight** are defined in `GLOSSARY.md`.

## Traceability

This clarification records the per-seat weight decision without modifying the immutable `SRS_v0.1` source file.
