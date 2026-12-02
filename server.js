const app = require('./src/app');

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`\n🚀 ClassPulse running locally at http://localhost:${PORT}`);
  console.log(`   • Landing / Join : http://localhost:${PORT}/`);
  console.log(`   • Teacher Login  : http://localhost:${PORT}/login.html\n`);
});
