// Inputs are normalized growth factors, not percentage values.
export function relativeExcess(productFactor,benchmarkFactor){
 return Number.isFinite(productFactor)&&Number.isFinite(benchmarkFactor)&&benchmarkFactor>0?productFactor/benchmarkFactor-1:null;
}
