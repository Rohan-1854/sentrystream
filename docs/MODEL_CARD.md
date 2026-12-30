# SentryStream research model card

## Scope and decision

This card covers the two saved research checkpoints compared in [model-comparison.json](model-comparison.json). The default application plays synthetic clips with generated boxes. It does not execute either model. The JSON field named `live_model` records a project selection. It provides no evidence of deployment or a live camera test.

Keep the current selection unchanged. The evidence does not establish a generalization winner. Do not use the scores to assert operational suitability, identify individuals or make decisions about people.

## Artifact identity

| Report key | File under data/weights | Recorded provenance |
|---|---|---|
| old | visdrone-yolo26n-best.pt | VisDrone, 60 epochs |
| new | india-yolo26n-best.pt | Continued on a VisDrone and UVH-26 mix for 15 epochs, selected epoch 10 |

The expected digests are in [VALIDATION.md](VALIDATION.md#checkpoints-compared). The local VisDrone training directory also contains a best.pt with a different digest. It is not interchangeable with the referenced file without further evidence. A hash verifies byte identity against the recorded reference. It does not prove the historical evaluation used those bytes. No weights are included in Git.

[Credits](CREDITS.md) records UVH-26 as CC BY 4.0 and references VisDrone, whose dataset page names no license. Confirm dataset, checkpoint and derived artifact permissions separately before redistribution. Keep restricted data and identifying footage outside this repository.

## Read the metrics by experiment

| Evaluation | Original | Continued | Interpretation |
|---|---:|---:|---|
| UVH-26, 330 validation images, size 960 | 0.1449 | 0.6500 | mAP50, checkpoint selection included this validation set |
| VisDrone, 548 validation images, size 960 | 0.3933 | 0.4244 | mAP50 with merged classes, same selection caveat |
| 21 manually corrected JPEG frames, size 1280 | 0.687 | 0.590 | Mean AP50 over seven classes with at least ten reference objects each |

The 21 frames contain 752 reference objects. Initial boxes came from the original and epoch-7 models. This may favor those versions over epoch 10. Nearby frames can be correlated. The 752 objects are not 752 independent scenes. Class-agnostic overlap counts use a 0.3 confidence cutoff and do not measure classification accuracy. Keep cached video scores separate from JPEG results. The comparison JSON reports mAP50-95 separately.

## Repeat the evidence checks

Run from the repository root using Python 3.11 or newer. The first command uses only tracked evidence. The second also requires local copies of both documented files.

~~~sh
python inference/audit_evidence.py
python inference/audit_evidence.py --weights data/weights
python -m pytest -q inference/tests/test_audit_evidence.py
~~~

The command checks metric ranges, metric ordering, reference counts by class and clip, validation mAP50 against the per-class mean, and the common-class mean to the recorded rounding precision. It emits JSON on success and exits nonzero on failure. It never deserializes a checkpoint. The existing Python CI suite discovers the evidence tests without private data. The local hash check is separate.

## Evidence still missing

- Independent human labels blinded to model outputs, with documented source rights and split overlap checks.
- An immutable run record tying the dataset version, label revision, evaluation code, environment and model hashes to the same run.
- Uncertainty estimates across independent source clips. Avoid ranking models from the 21-frame sample.
- Verification of exported runtime artifacts separately from the two PyTorch files.

A passing evidence check is not a new inference run, training reproduction, safety assessment or production certification.
