export async function boundedReview(render) {
  let previous = Infinity;
  for (let attempt = 0; attempt < 2; attempt++) {
    const report = await render(attempt);
    if (!report.defects.length) return { ...report, status: "clear" };
    if (report.defects.length >= previous)
      return { ...report, status: "no-progress" };
    if (attempt === 1) return { ...report, status: "limit" };
    previous = report.defects.length;
  }
}
