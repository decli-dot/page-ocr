const exportOptions = Object.freeze({
  minTarget: 1200,
  maxTarget: 3840,
  targetStep: 120,
  normalize(value) {
    const requested = value?.target;
    const validTarget = Number.isInteger(requested) && requested >= this.minTarget &&
      requested <= this.maxTarget && (requested - this.minTarget) % this.targetStep === 0;
    return { ocr: value?.ocr !== false, upscale: value?.upscale !== false, target: validTarget ? requested : this.maxTarget };
  },
});
