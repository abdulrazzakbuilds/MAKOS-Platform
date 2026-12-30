/**
 * MAKOS Agents layer — agent registry.
 * ATLAS (AI Analyst) and NOVA (AI Scientist), interconnected via shared tools.
 */
import type { AgentDefinition, AgentTool } from '@/types/makos';

const t = (
  id: string,
  name: string,
  description: string,
  category: AgentTool['category'],
  plane: AgentTool['plane']
): AgentTool => ({ id, name, description, category, plane });

const dataTools: AgentTool[] = [
  t('list_datasets', 'List datasets', 'Enumerate every connected dataset with row counts.', 'data', 'mercury'),
  t('inspect_schema', 'Inspect schema', 'Return columns and types for one dataset table.', 'data', 'mercury'),
  t('run_query', 'Run SQL query', 'Execute a read-only SQLite SELECT and return rows.', 'data', 'mercury'),
];

const vizTools: AgentTool[] = [
  t('build_chart', 'Build chart', 'Render any of the 19 chart types (stacked/grouped bars, treemap, funnel, gauge, waterfall, heatmap, boxplot, histogram and more) with aggregations, calculated measures, filters, trendlines and forecasts.', 'viz', 'agents'),
  t('build_dashboard', 'Build dashboard', 'Persist a multi-chart dashboard from tile chart requests (or compose one from query output).', 'viz', 'agents'),
];

const miningTools: AgentTool[] = [
  t('descriptive_stats', 'Descriptive statistics', 'Count, mean, median, mode, quartiles, IQR, std dev, skewness per numeric column.', 'mining', 'agents'),
  t('correlation_matrix', 'Correlation matrix', 'Pearson + Spearman correlations with t-test p-values for every numeric column pair.', 'mining', 'agents'),
  t('linear_regression', 'Linear regression', 'Simple and multiple OLS with coefficients, std errors, R², adjusted R², F-statistic.', 'mining', 'agents'),
  t('logistic_regression', 'Logistic regression', 'Binary classifier via gradient descent: coefficients, accuracy, precision/recall/F1, confusion matrix, ROC AUC.', 'mining', 'agents'),
  t('kmeans_clustering', 'K-means clustering', 'k-means++ clustering with inertia + silhouette scoring.', 'mining', 'agents'),
  t('hierarchical_clustering', 'Hierarchical clustering', 'Agglomerative Ward-linkage dendrogram with cut-at-k clusters and merge heights.', 'mining', 'agents'),
  t('dbscan_clustering', 'DBSCAN clustering', 'Density-based clustering with eps/minPts, auto-estimated eps, noise point flagging.', 'mining', 'agents'),
  t('decision_tree', 'Decision tree', 'CART classification tree (Gini) with feature importances and holdout accuracy/F1.', 'mining', 'agents'),
  t('knn_classifier', 'k-NN classifier', 'k-nearest-neighbor classification with 80/20 split, accuracy/precision/recall/F1 and k sweep.', 'mining', 'agents'),
  t('naive_bayes', 'Naive Bayes', 'Gaussian Naive Bayes classifier with 80/20 holdout metrics and confusion matrix.', 'mining', 'agents'),
  t('apriori_rules', 'Association rules', 'Apriori association-rule mining from categorical columns with support, confidence and lift.', 'mining', 'agents'),
  t('pca_analysis', 'PCA', 'Principal component analysis: eigenvalues, explained variance, loadings, component scores.', 'mining', 'agents'),
  t('outlier_detection', 'Outlier detection', 'Z-score, IQR fence or Local Outlier Factor (LOF) outlier rows with scores.', 'mining', 'agents'),
  t('forecast_trend', 'Forecast trend', 'Linear trend, Holt-Winters additive seasonal, or moving-average forecast with future periods.', 'mining', 'agents'),
  t('hypothesis_testing', 'Hypothesis testing', 'One/two-sample t-tests (Welch), one-way ANOVA, chi-square independence test with p-values.', 'mining', 'agents'),
  t('time_series_decomposition', 'Time series decomposition', 'Classical additive decomposition into trend, seasonal indices and residual.', 'mining', 'agents'),
  t('feature_engineering', 'Feature engineering', 'Derive ratios, log transforms, month parts, one-hot features into a new table.', 'mining', 'agents'),
];

const profileTool: AgentTool = t(
  'profile_dataset',
  'Profile dataset',
  'Column types, nulls, distincts, min/max, top values and histograms.',
  'data',
  'mercury'
);

const summaryTool: AgentTool = t(
  'business_summary',
  'Business summary',
  'Totals, averages and growth metrics for a dataset or query result.',
  'viz',
  'agents'
);

const reportTool: AgentTool = t(
  'scientific_report',
  'Scientific report',
  'Assemble a structured report artifact from analysis results.',
  'knowledge',
  'venus'
);

const searchTool: AgentTool = t(
  'search_knowledge',
  'Search knowledge',
  'Retrieve relevant passages from the Venus knowledge base.',
  'knowledge',
  'venus'
);

export const AGENTS: AgentDefinition[] = [
  {
    id: 'analyst',
    name: 'AI Analyst',
    codename: 'ATLAS',
    tagline: 'Visualization & business intelligence',
    description:
      'ATLAS is the company BI desk. Give it any connected dataset — including the full Meridian ' +
      'Dynamics company ledgers — and it plans a short tool sequence, executes it against live data, ' +
      'then synthesizes findings and full dashboards for decision-makers. It grounds answers in the ' +
      'company knowledge base when policies, reports or registry context matter.',
    capabilities: [
      '19 CHART TYPES (BAR→SANKEY-CLASS RANGE): STACKED/GROUPED, TREEMAP, FUNNEL, GAUGE, WATERFALL, HEATMAP, BOXPLOT, HISTOGRAM',
      'CALCULATED MEASURES + TRENDLINES + HOLT-WINTERS FORECAST OVERLAYS',
      'FULL DASHBOARD AUTHORING — multi-chart persisted dashboards from one natural-language ask',
      'Complete access to the Meridian Dynamics company ledgers: finance, workforce, inventory, service desk, expenses, projects, deals, registry',
      'Knowledge-grounded analysis — cites company policies and reports (Venus) when relevant',
      'Aggregations (sum, avg, count, count_distinct, min, max, median) with filters and slicers',
      'Dataset profiling: nulls, distincts, distributions, top values',
      'Business summaries with totals, averages and growth',
      'Read-only SQL generation with guard-railed execution',
      'Interconnected: shares statistical tools with NOVA (descriptive stats, k-means, regression, forecasting, PCA, hierarchical clustering)',
    ],
    tools: [
      ...dataTools,
      profileTool,
      ...vizTools,
      summaryTool,
      searchTool,
      t('descriptive_stats', 'Descriptive statistics', 'Count, mean, median, mode, quartiles, IQR, std dev, skewness per numeric column.', 'mining', 'agents'),
      t('kmeans_clustering', 'K-means clustering', 'k-means++ clustering with silhouette scoring.', 'mining', 'agents'),
      t('linear_regression', 'Linear regression', 'Simple and multiple OLS with coefficients, std errors, R², adjusted R², F-statistic.', 'mining', 'agents'),
      t('forecast_trend', 'Forecast trend', 'Linear trend, Holt-Winters additive seasonal, or moving-average forecast with future periods.', 'mining', 'agents'),
      t('pca_analysis', 'PCA', 'Principal component analysis: eigenvalues, explained variance, loadings, component scores.', 'mining', 'agents'),
      t('hierarchical_clustering', 'Hierarchical clustering', 'Agglomerative Ward-linkage dendrogram with cut-at-k clusters and merge heights.', 'mining', 'agents'),
    ],
    accent: 'amber',
    status: 'online',
    model: 'glm-4-plus',
  },
  {
    id: 'scientist',
    name: 'AI Scientist',
    codename: 'NOVA',
    tagline: 'Data mining & data science operations',
    description:
      'NOVA is the mining rig of the agents layer. It runs a complete data-mining library in the ' +
      'kernel — descriptive stats, correlation matrices with p-values, multiple OLS and logistic ' +
      'regression, k-means / hierarchical / DBSCAN clustering, CART decision trees, k-NN and Naive ' +
      'Bayes classifiers, Apriori association rules, PCA, outlier detection (z / IQR / LOF), ' +
      'forecasting (trend / Holt-Winters), hypothesis testing and time-series decomposition — over ' +
      'any connected dataset including the full Meridian Dynamics company ledgers, then explains ' +
      'the numbers in plain language, grounded in company policies and reports when relevant. Ask ' +
      'for a full end-to-end analysis and NOVA runs the automated data science pipeline.',
    capabilities: [
      'Complete access to the Meridian Dynamics company ledgers: finance, workforce, inventory, service desk, expenses, projects, deals, registry',
      'Descriptive statistics: mean, median, mode, quartiles, IQR, std dev, skewness',
      'Correlation matrices: Pearson + Spearman with t-test p-values',
      'Regression: multiple OLS (adjusted R², F-test) and logistic (ROC AUC, F1)',
      'Clustering: k-means++, hierarchical (Ward dendrogram), DBSCAN with noise flagging',
      'Classification: decision tree (CART/Gini), k-NN, Gaussian Naive Bayes',
      'Association rules (Apriori) with support, confidence and lift',
      'PCA: eigenvalues, explained variance, loadings, component scores',
      'Outlier detection: z-score, IQR fences, Local Outlier Factor',
      'Forecasting: linear trend, Holt-Winters seasonal, moving-average smoothing',
      'Hypothesis testing: t-tests (Welch), one-way ANOVA, chi-square independence',
      'Time-series decomposition: trend / seasonal / residual (additive)',
      'End-to-end data science pipeline: profiling → cleaning → EDA → mining → evaluation → report',
      'Knowledge-grounded science — cites company policies and reports (Venus) when relevant',
      'Interconnected: shares chart-building and dashboard tools with ATLAS',
    ],
    tools: [...dataTools, ...miningTools, reportTool, searchTool, ...vizTools],
    accent: 'emerald',
    status: 'online',
    model: 'glm-4-plus',
  },
];

export function getAgent(id: string): AgentDefinition | undefined {
  return AGENTS.find((a) => a.id === id);
}
