begin;

insert into public.yield_documents (
  id,
  document_type,
  title,
  source_path,
  source_uri,
  content_hash,
  summary,
  metadata,
  pinecone_namespace,
  indexed_at
) values
(
  '00000000-0000-0000-0000-000000000101',
  'yield_report',
  '1차 반도체 수율 저하 원인 분석 보고서',
  'yield.pdf',
  '/yield.pdf',
  'yield-pdf-v1',
  '1,250개 웨이퍼 데이터의 수율 저하 원인, 상관관계, 모델 비교 결과를 정리한 보고서입니다.',
  jsonb_build_object(
    'lot_id', 'LOT_0001',
    'yield_grade', 'medium',
    'source_kind', 'pdf',
    'related_process_variables', jsonb_build_array('critical_dimension', 'vth', 'oxide_thickness', 'defect_density', 'resistance'),
    'content', 'Toy Project report on semiconductor yield degradation analysis and prediction. 1,250 wafer observations across a 50-day process window. Yield range 0.15 to 0.98. Key explanatory variables: critical dimension, Vth, oxide thickness, defect density, resistance. Correlation insight: critical dimension, Vth, and oxide thickness are the strongest candidates. Random Forest outperforms linear regression. ADASYN improves minority-class recall in the classification experiment. The final dashboard includes KPI, daily yield trend, and lot box plots.'
  ),
  'yield-documents',
  now()
),
(
  '00000000-0000-0000-0000-000000000102',
  'analysis_note',
  '수율 분석 Jupyter Notebook',
  'yield-code.ipynb',
  'https://colab.research.google.com/drive/1cz92tfLeBK5IyVjmw56b85khFxSZeKMX?usp=drive_link',
  'yield-code-ipynb-v1',
  'EDA, 로지스틱 회귀, 산점도, 변수 분포 분석, 합격/불합격 분류 실험을 담은 분석 노트북입니다.',
  jsonb_build_object(
    'lot_id', 'LOT_0001',
    'yield_grade', 'medium',
    'source_kind', 'notebook',
    'related_process_variables', jsonb_build_array('critical_dimension', 'vth', 'defect_density', 'resistance', 'oxide_thickness'),
    'content', 'Notebook workflow: install streamlit, plotly, openpyxl, pyngrok, and koreanize_matplotlib; load semiconductor_yield_forecasting_data.csv; rename columns to Korean labels; create pass variable from yield >= 0.9; fit logistic regression using exposure time and resistivity; plot scatter plots and numeric-variable-vs-yield charts; compare regression and classification models; analyze class imbalance and ADASYN improvements.'
  ),
  'yield-documents',
  now()
)
on conflict (source_path, content_hash) do update set
  title = excluded.title,
  source_uri = excluded.source_uri,
  summary = excluded.summary,
  metadata = excluded.metadata,
  pinecone_namespace = excluded.pinecone_namespace,
  indexed_at = excluded.indexed_at,
  updated_at = now();

commit;
