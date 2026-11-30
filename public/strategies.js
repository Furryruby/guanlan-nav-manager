export const STRATEGIES=['股票','期货','指数增强'];
export function classifyStrategy(product){
 if(product.strategyMode==='manual'&&STRATEGIES.includes(product.strategy))return product.strategy;
 const detail=product.strategyDetail??(!product.strategyMode?product.strategy||'':'');
 const text=`${product.name||''} ${detail}`;
 if(/指数|指增|沪深|中证|上证50|科创50|创业板|北证50|(?:^|\D)(?:300|500|1000|2000)(?:\D|$)/i.test(text))return '指数增强';
 if(/股票/.test(text))return '股票';
 return '期货';
}
export function normalizeStrategy(product){
 const strategyMode=product.strategyMode||(STRATEGIES.includes(product.strategy)?'manual':'auto');
 const strategyDetail=product.strategyDetail??(STRATEGIES.includes(product.strategy)?'':product.strategy||'');
 const result={...product,strategyMode,strategyDetail};result.strategy=classifyStrategy(result);return result;
}
